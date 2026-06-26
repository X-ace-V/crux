// services/liveAssist/annotations/grounding.ts
// Stage 2 of the annotation pipeline: turn natural-language target
// descriptions into bounding boxes (grounding), and check rendered marks
// against a composited screenshot (verification).
//
// Accuracy comes from three things:
//   1. The caller feeds a FULL-RESOLUTION frame (requested on demand from
//      the renderer), not the blurry 720p stream thumbnail.
//   2. Provider-native box formats — Gemini models are literally trained to
//      ground with `box_2d: [ymin, xmin, ymax, xmax]` (0-1000); asking them
//      in that exact dialect is dramatically more accurate than a made-up
//      schema. Other providers get a generic [x, y, w, h] format.
//   3. A zoom refinement pass: small targets get their coarse box cropped
//      out of the full-res frame (sharp/libvips, off the event loop) and
//      re-grounded inside the crop, then mapped back — coarse finds the
//      neighborhood, the zoom pass nails the pixels.
//
// All calls reuse the live-assist streaming adapters via systemPromptOverride
// and rawUserText, so whichever provider the user keyed in does the work.

import sharp from 'sharp';
import { streamHint } from '../llm/index.js';
import type { ResolvedProvider } from '../llm/index.js';
import { extractJsonArray, type NormBox } from './types.js';
import { createLogger } from '../../../utils/logger.js';

const log = createLogger('LIVE-ANNOTATE');

const GROUND_MAX_TOKENS = 1500;
const REFINE_MAX_TOKENS = 400;
const VERIFY_MAX_TOKENS = 1200;
// Refine only targets smaller than this (norm units) — big boxes (panels,
// map regions) don't benefit, small ones (buttons, icons, labels) do.
const REFINE_MAX_SIZE = 250;
const MAX_REFINES = 5;

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface GroundTarget {
  id: number;
  description: string;
}

export interface GroundResult {
  /** id → box; targets the model couldn't find are absent. */
  boxes: Map<number, NormBox>;
  usage: LlmUsage | null;
}

export interface VerifyCheck {
  id: number;
  /** What the mark is supposed to indicate. */
  target: string;
  /** What was drawn, e.g. "a red circle". */
  markDescription: string;
}

export interface VerifyVerdict {
  id: number;
  ok: boolean;
  /** Corrected box when the model judged the mark misplaced AND could locate the target. */
  correctedBox?: NormBox;
}

export interface VerifyResult {
  verdicts: VerifyVerdict[];
  usage: LlmUsage | null;
}

// ── provider-native box formats ──────────────────────────────────────────────

interface BoxFormat {
  /** Prose explaining the coordinate convention, injected into prompts. */
  spec: string;
  /** JSON key the model writes the box under. */
  key: string;
  /** Example value for the prompts. */
  example: string;
  /** Parse the model's raw box value into our [x, y, w, h] 0-1000. */
  parse: (raw: unknown) => NormBox | null;
}

const clampBox = (x: number, y: number, w: number, h: number): NormBox | null => {
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const cx = Math.min(1000, Math.max(0, x));
  const cy = Math.min(1000, Math.max(0, y));
  const cw = Math.min(1000 - cx, Math.max(1, w));
  const ch = Math.min(1000 - cy, Math.max(1, h));
  return [cx, cy, cw, ch];
};

const num4 = (raw: unknown): number[] | null => {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const nums = raw.slice(0, 4).map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : NaN));
  return nums.some(Number.isNaN) ? null : nums;
};

/** Gemini's native grounding dialect — what the model was trained on. */
const GEMINI_FORMAT: BoxFormat = {
  spec: 'Boxes use the key "box_2d" with the value [ymin, xmin, ymax, xmax]: coordinates normalized to 0-1000, where y runs top to bottom and x runs left to right.',
  key: 'box_2d',
  example: '"box_2d": [40, 120, 70, 200]',
  parse: (raw) => {
    const n = num4(raw);
    if (!n) return null;
    const [ymin, xmin, ymax, xmax] = n;
    return clampBox(xmin, ymin, xmax - xmin, ymax - ymin);
  },
};

const GENERIC_FORMAT: BoxFormat = {
  spec: 'Boxes use the key "box" with the value [x, y, width, height]: x/y are the box\'s TOP-LEFT corner, all values normalized to 0-1000 of the image (x left to right, y top to bottom).',
  key: 'box',
  example: '"box": [120, 40, 80, 30]',
  parse: (raw) => {
    const n = num4(raw);
    if (!n) return null;
    return clampBox(n[0], n[1], n[2], n[3]);
  },
};

/**
 * Pixel-space format for models NOT trained on the 0-1000 box dialect (Claude,
 * GPT, Grok). The 0-1000 normalized box is what *Gemini* was trained on; other
 * models flounder at it. Following Clicky (which gets pinpoint coords out of a
 * plain Sonnet), we instead tell the model the image's EXACT pixel size and ask
 * for integer pixel coordinates in that concrete space — then divide back into
 * our internal 0-1000. Same model, far better numbers.
 */
const pixelFormat = (width: number, height: number): BoxFormat => ({
  spec: `The image is exactly ${width}x${height} pixels. Give INTEGER PIXEL coordinates in THIS image's space: (0,0) is the top-left corner, x increases rightward up to ${width}, y increases downward up to ${height}. Read positions straight off the pixels — do NOT normalize.`,
  key: 'box',
  example: `"box": [${Math.round(width * 0.12)}, ${Math.round(height * 0.08)}, 90, 32]`,
  parse: (raw) => {
    const n = num4(raw);
    if (!n) return null;
    const [x, y, w, h] = n;
    return clampBox((x / width) * 1000, (y / height) * 1000, (w / width) * 1000, (h / height) * 1000);
  },
});

/** Read a JPEG's pixel dimensions from its SOF marker — no full decode. */
const jpegDimensions = (base64: string): { width: number; height: number } | null => {
  try {
    const buf = Buffer.from(base64, 'base64');
    let i = 2; // skip SOI (FFD8)
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      // SOF0..SOF15 carry the frame size (skip DHT C4, JPG C8, DAC CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + buf.readUInt16BE(i + 2); // jump past this segment
    }
  } catch { /* fall through */ }
  return null;
};

// Pixel-coordinate models internally resize to ~1568px, so stating a larger
// size makes their coords drift; at ~1280 the dims we state match what they
// see and coords land. Gemini is exempt — box_2d is normalized.
const GROUNDING_MAX_DIM = 1280;

const isGemini = (resolved: ResolvedProvider): boolean =>
  resolved.providerId === 'google' || /gemini/i.test(resolved.modelId);

interface PreparedFrame {
  /** JPEG base64 to actually send the model (downscaled for pixel providers). */
  frame: string;
  /** Coordinate format matching the (possibly resized) frame. */
  fmt: BoxFormat;
}

/** Frame + coordinate format per provider: Gemini → full-res box_2d; others →
 *  downscaled to GROUNDING_MAX_DIM with pixel coords. Output is always 0-1000. */
const prepareForGrounding = async (
  resolved: ResolvedProvider,
  frameJpegBase64: string,
): Promise<PreparedFrame> => {
  if (isGemini(resolved)) return { frame: frameJpegBase64, fmt: GEMINI_FORMAT };
  try {
    const { data, info } = await sharp(Buffer.from(frameJpegBase64, 'base64'))
      .resize(GROUNDING_MAX_DIM, GROUNDING_MAX_DIM, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    if (info.width && info.height) {
      return { frame: data.toString('base64'), fmt: pixelFormat(info.width, info.height) };
    }
  } catch (err) {
    log.warn('grounding downscale failed; sending original', err);
  }
  const dims = jpegDimensions(frameJpegBase64);
  return { frame: frameJpegBase64, fmt: dims ? pixelFormat(dims.width, dims.height) : GENERIC_FORMAT };
};

// ── prompts ──────────────────────────────────────────────────────────────────

const groundingPrompt = (fmt: BoxFormat) => `You are a precise visual
grounding engine. You receive a screenshot of a computer screen and a
numbered list of target descriptions. For each target, locate the described
element in the screenshot and return a tight bounding box around it.

${fmt.spec}

Respond with ONLY a JSON array — no markdown fences, no commentary:
[{"id": 1, "found": true, ${fmt.example}}, {"id": 2, "found": false}]

Rules:
- Examine the screenshot carefully before answering. Read visible text to
  disambiguate similar elements.
- Boxes must be TIGHT around the described element (the clickable control,
  the text label, the icon), not the whole region containing it.
- If a description could match several elements, pick the one that best
  fits the description's positional hints.
- Set "found": false rather than guessing wildly when the element is not
  visible.`;

const refinePrompt = (fmt: BoxFormat) => `You are a precise visual grounding
engine. The image is a ZOOMED-IN CROP of a computer screen, centered on
roughly where a target element should be. Locate the target exactly.

${fmt.spec} Coordinates are relative to THIS cropped image.

Respond with ONLY a JSON array containing one object:
[{"id": 1, "found": true, ${fmt.example}}]
or [{"id": 1, "found": false}] if the target is not in this crop.

The box must be TIGHT around the element — this answer is used for
pixel-accurate on-screen marking.`;

const verifyPrompt = (fmt: BoxFormat) => `You are a strict QA checker for
on-screen annotations. You receive a screenshot of a computer screen onto
which colored annotation marks have been digitally drawn, plus a numbered
list of checks. For each check, judge whether the described mark correctly
indicates the described target element.

${fmt.spec}

Respond with ONLY a JSON array — no markdown fences, no commentary:
[{"id": 1, "ok": true}, {"id": 2, "ok": false, ${fmt.example}}]

Rules:
- "ok": true when the mark clearly lands on or tightly encloses the target.
- "ok": false when the mark is on the wrong element, floats over nothing,
  or is far enough off that a user would be confused. In that case also
  return the CORRECT tight bounding box of the target if you can locate
  it; omit the box if the target is not visible at all.
- Be strict about wrong-element mistakes, lenient about a few pixels of
  padding.`;

// ── LLM plumbing ─────────────────────────────────────────────────────────────

/** Run a one-shot vision call through the user's resolved provider and collect the full text. */
const completeVision = async (
  resolved: ResolvedProvider,
  systemPrompt: string,
  userText: string,
  frameJpegBase64: string,
  maxOutputTokens: number,
): Promise<{ text: string; usage: LlmUsage | null }> => {
  let text = '';
  let usage: LlmUsage | null = null;
  for await (const chunk of streamHint(
    {
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      apiKey: resolved.apiKey,
      transcripts: [],
      triggerReason: 'manual',
      maxOutputTokens,
      frameJpegBase64,
      systemPromptOverride: systemPrompt,
      rawUserText: userText,
      minimizeLatency: true,
    },
    new AbortController().signal,
  )) {
    if (chunk.type === 'token') text += chunk.text;
    else if (chunk.type === 'usage') usage = { inputTokens: chunk.inputTokens, outputTokens: chunk.outputTokens };
  }
  return { text, usage };
};

const addUsage = (a: LlmUsage | null, b: LlmUsage | null): LlmUsage | null => {
  if (!a) return b;
  if (!b) return a;
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens };
};

// ── zoom refinement (sharp crop — native, runs off the event loop) ────────────

interface FrameDims {
  width: number;
  height: number;
}

/** Crop origin + size in source-image pixels, for mapping the result back. */
interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Padded region around a coarse box (3× its size, floored so tiny icons keep
 *  context), in source pixels. */
const cropRectAround = (dims: FrameDims, coarse: NormBox): CropRect => {
  const boxX = (coarse[0] / 1000) * dims.width;
  const boxY = (coarse[1] / 1000) * dims.height;
  const boxW = (coarse[2] / 1000) * dims.width;
  const boxH = (coarse[3] / 1000) * dims.height;
  const cropW = Math.min(dims.width, Math.max(boxW * 3, 380));
  const cropH = Math.min(dims.height, Math.max(boxH * 3, 300));
  const left = Math.round(Math.min(Math.max(boxX + boxW / 2 - cropW / 2, 0), dims.width - cropW));
  const top = Math.round(Math.min(Math.max(boxY + boxH / 2 - cropH / 2, 0), dims.height - cropH));
  return { left, top, width: Math.round(cropW), height: Math.round(cropH) };
};

/** Map a box normalized to the crop back into the full frame's 0-1000 space. */
const mapCropBoxToFrame = (cropBox: NormBox, rect: CropRect, dims: FrameDims): NormBox | null => {
  const px = rect.left + (cropBox[0] / 1000) * rect.width;
  const py = rect.top + (cropBox[1] / 1000) * rect.height;
  const pw = (cropBox[2] / 1000) * rect.width;
  const ph = (cropBox[3] / 1000) * rect.height;
  return clampBox(
    (px / dims.width) * 1000,
    (py / dims.height) * 1000,
    (pw / dims.width) * 1000,
    (ph / dims.height) * 1000,
  );
};

const refineOne = async (
  resolved: ResolvedProvider,
  frameBuffer: Buffer,
  dims: FrameDims,
  target: GroundTarget,
  coarse: NormBox,
): Promise<{ box: NormBox | null; usage: LlmUsage | null }> => {
  const rect = cropRectAround(dims, coarse);
  let cropJpegBase64: string;
  try {
    // extract+encode is native (libvips) and runs on sharp's own thread pool,
    // so cropping the full-res frame never stalls the response stream's loop.
    const cropped = await sharp(frameBuffer).extract(rect).jpeg({ quality: 85 }).toBuffer();
    cropJpegBase64 = cropped.toString('base64');
  } catch (err) {
    log.warn(`crop failed for target ${target.id}`, err);
    return { box: null, usage: null };
  }
  // Pixel coords are normalized to 0-1000 of the crop, so mapCropBoxToFrame
  // maps back regardless of the (possibly downscaled) sent resolution.
  const { frame, fmt } = await prepareForGrounding(resolved, cropJpegBase64);
  try {
    const { text, usage } = await completeVision(
      resolved,
      refinePrompt(fmt),
      `Locate this target in the image: ${target.description}`,
      frame,
      REFINE_MAX_TOKENS,
    );
    const arr = extractJsonArray(text);
    const item = (arr as any[] | null)?.[0];
    if (!item || item.found === false) return { box: null, usage };
    const cropBox = fmt.parse(item[fmt.key] ?? item.box ?? item.box_2d);
    if (!cropBox) return { box: null, usage };
    return { box: mapCropBoxToFrame(cropBox, rect, dims), usage };
  } catch (err) {
    log.warn(`refine failed for target ${target.id}`, err);
    return { box: null, usage: null };
  }
};

// ── public API ───────────────────────────────────────────────────────────────

/**
 * Coarse pass: resolve target descriptions to bounding boxes in ONE vision
 * call over the whole frame. This is the latency-critical path — the caller
 * draws marks from these boxes immediately and runs refineTargets() in the
 * background afterwards.
 */
export const groundTargets = async (
  resolved: ResolvedProvider,
  frameJpegBase64: string,
  targets: GroundTarget[],
): Promise<GroundResult> => {
  const { frame, fmt } = await prepareForGrounding(resolved, frameJpegBase64);
  const list = targets.map((t) => `${t.id}. ${t.description}`).join('\n');
  const userText = `Locate these targets in the screenshot:\n${list}`;
  const { text, usage } = await completeVision(
    resolved, groundingPrompt(fmt), userText, frame, GROUND_MAX_TOKENS,
  );
  const boxes = new Map<number, NormBox>();
  const arr = extractJsonArray(text);
  if (!arr) {
    log.warn(`grounding returned unparseable output: ${text.slice(0, 200)}`);
    return { boxes, usage };
  }
  for (const item of arr as any[]) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'number' ? item.id : NaN;
    if (Number.isNaN(id) || item.found === false) continue;
    const box = fmt.parse(item[fmt.key] ?? item.box ?? item.box_2d);
    if (box) boxes.set(id, box);
  }
  log.info(`grounded ${boxes.size}/${targets.length} targets via ${resolved.providerId}/${resolved.modelId} (${fmt.key})`);
  return { boxes, usage };
};

export interface RefineResult {
  /** Copy of the input boxes with refined entries swapped in. */
  boxes: Map<number, NormBox>;
  usage: LlmUsage | null;
  /** True when at least one box actually moved. */
  changed: boolean;
}

/**
 * Zoom pass: re-ground small targets inside a full-res crop of their coarse
 * neighborhood and map the result back. Runs OFF the critical path — marks
 * are already on screen from the coarse pass; the caller re-renders only
 * when something moved.
 */
export const refineTargets = async (
  resolved: ResolvedProvider,
  hdJpegBase64: string,
  targets: GroundTarget[],
  coarse: Map<number, NormBox>,
): Promise<RefineResult> => {
  const boxes = new Map(coarse);
  const refinable = targets.filter((t) => {
    const b = coarse.get(t.id);
    return b && b[2] <= REFINE_MAX_SIZE && b[3] <= REFINE_MAX_SIZE;
  }).slice(0, MAX_REFINES);
  if (refinable.length === 0) return { boxes, usage: null, changed: false };

  // Dimensions come from the JPEG header (no decode); sharp decodes per crop
  // off-thread inside refineOne.
  const dims = jpegDimensions(hdJpegBase64);
  if (!dims) return { boxes, usage: null, changed: false };
  const frameBuffer = Buffer.from(hdJpegBase64, 'base64');

  const results = await Promise.all(
    refinable.map((t) => refineOne(resolved, frameBuffer, dims, t, coarse.get(t.id)!)),
  );
  let usage: LlmUsage | null = null;
  let refined = 0;
  results.forEach((r, i) => {
    usage = addUsage(usage, r.usage);
    if (r.box) {
      boxes.set(refinable[i].id, r.box);
      refined++;
    }
  });
  log.info(`zoom-refined ${refined}/${refinable.length} targets`);
  return { boxes, usage, changed: refined > 0 };
};

/** Check rendered marks against a composited (frame + marks) screenshot. */
export const verifyAnnotations = async (
  resolved: ResolvedProvider,
  compositeJpegBase64: string,
  checks: VerifyCheck[],
): Promise<VerifyResult> => {
  const { frame, fmt } = await prepareForGrounding(resolved, compositeJpegBase64);
  const list = checks
    .map((c) => `${c.id}. Mark: ${c.markDescription} — should indicate: ${c.target}`)
    .join('\n');
  const userText = `Verify these annotation marks in the screenshot:\n${list}`;
  const { text, usage } = await completeVision(
    resolved, verifyPrompt(fmt), userText, frame, VERIFY_MAX_TOKENS,
  );
  const verdicts: VerifyVerdict[] = [];
  const arr = extractJsonArray(text);
  if (!arr) {
    log.warn(`verification returned unparseable output: ${text.slice(0, 200)}`);
    return { verdicts, usage };
  }
  for (const item of arr as any[]) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'number' ? item.id : NaN;
    if (Number.isNaN(id)) continue;
    if (item.ok === true) {
      verdicts.push({ id, ok: true });
    } else {
      const correctedBox = fmt.parse(item[fmt.key] ?? item.box ?? item.box_2d) ?? undefined;
      verdicts.push({ id, ok: false, ...(correctedBox ? { correctedBox } : {}) });
    }
  }
  return { verdicts, usage };
};
