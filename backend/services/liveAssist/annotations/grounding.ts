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
//      out of the full-res frame (jpeg-js, pure JS) and re-grounded inside
//      the crop, then mapped back — coarse finds the neighborhood, the
//      zoom pass nails the pixels.
//
// All calls reuse the live-assist streaming adapters via systemPromptOverride
// and rawUserText, so whichever provider the user keyed in does the work.

import jpeg from 'jpeg-js';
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

// Cap the long edge for pixel-coordinate providers. Vision models internally
// resize images to ~1568px and reason on THAT; if we send a bigger image but
// state its full dimensions, the model's coords (scaled back up from its
// downsampled view) drift. Sending it at ~1280 — at/below that internal size —
// means the dims we state match what the model sees, so pixel coords land
// exactly. This is Clicky's 1280px recipe. Gemini is exempt: box_2d is
// normalized 0-1000, resolution-independent, and detail helps it spot small UI.
const GROUNDING_MAX_DIM = 1280;

const isGemini = (resolved: ResolvedProvider): boolean =>
  resolved.providerId === 'google' || /gemini/i.test(resolved.modelId);

interface PreparedFrame {
  /** JPEG base64 to actually send the model (downscaled for pixel providers). */
  frame: string;
  /** Coordinate format matching the (possibly resized) frame. */
  fmt: BoxFormat;
}

/**
 * Pick the coordinate format AND the frame to send. Gemini → its trained 0-1000
 * dialect on the full-res frame. Everyone else → downscale to GROUNDING_MAX_DIM
 * and ask for integer pixels in the resized dimensions (so the model sees the
 * image ~1:1 and the coords land). Output boxes stay 0-1000 regardless, so the
 * downscale is invisible to everything downstream.
 */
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

// ── zoom refinement (jpeg-js crop) ───────────────────────────────────────────

interface DecodedImage {
  data: Uint8Array;
  width: number;
  height: number;
}

const decodeFrame = (jpegBase64: string): DecodedImage | null => {
  try {
    const buf = Buffer.from(jpegBase64, 'base64');
    const img = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512 });
    return { data: img.data, width: img.width, height: img.height };
  } catch (err) {
    log.warn('frame decode for refinement failed', err);
    return null;
  }
};

interface CropResult {
  jpegBase64: string;
  /** Crop origin + size in source-image pixels (for mapping back). */
  rect: { x: number; y: number; w: number; h: number };
}

/** Cut a padded region around a coarse box out of the decoded frame. */
const cropAround = (img: DecodedImage, coarse: NormBox): CropResult | null => {
  try {
    const bx = (coarse[0] / 1000) * img.width;
    const by = (coarse[1] / 1000) * img.height;
    const bw = (coarse[2] / 1000) * img.width;
    const bh = (coarse[3] / 1000) * img.height;
    // 3× the coarse box, with a floor so tiny icons still get real context.
    const cw = Math.min(img.width, Math.max(bw * 3, 380));
    const ch = Math.min(img.height, Math.max(bh * 3, 300));
    const cx = Math.round(Math.min(Math.max(bx + bw / 2 - cw / 2, 0), img.width - cw));
    const cy = Math.round(Math.min(Math.max(by + bh / 2 - ch / 2, 0), img.height - ch));
    const w = Math.round(cw);
    const h = Math.round(ch);

    const out = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row++) {
      const srcStart = ((cy + row) * img.width + cx) * 4;
      out.set(img.data.subarray(srcStart, srcStart + w * 4), row * w * 4);
    }
    const encoded = jpeg.encode({ data: out, width: w, height: h }, 85);
    return {
      jpegBase64: Buffer.from(encoded.data).toString('base64'),
      rect: { x: cx, y: cy, w, h },
    };
  } catch (err) {
    log.warn('crop failed', err);
    return null;
  }
};

/** Map a box normalized to the crop back into the full frame's 0-1000 space. */
const mapCropBoxToFrame = (
  cropBox: NormBox,
  rect: CropResult['rect'],
  img: DecodedImage,
): NormBox | null => {
  const px = rect.x + (cropBox[0] / 1000) * rect.w;
  const py = rect.y + (cropBox[1] / 1000) * rect.h;
  const pw = (cropBox[2] / 1000) * rect.w;
  const ph = (cropBox[3] / 1000) * rect.h;
  return clampBox(
    (px / img.width) * 1000,
    (py / img.height) * 1000,
    (pw / img.width) * 1000,
    (ph / img.height) * 1000,
  );
};

const refineOne = async (
  resolved: ResolvedProvider,
  img: DecodedImage,
  target: GroundTarget,
  coarse: NormBox,
): Promise<{ box: NormBox | null; usage: LlmUsage | null }> => {
  const crop = cropAround(img, coarse);
  if (!crop) return { box: null, usage: null };
  // Pixel coords are normalized to 0-1000 of the crop, so mapCropBoxToFrame
  // maps back regardless of the (possibly downscaled) sent resolution.
  const { frame, fmt } = await prepareForGrounding(resolved, crop.jpegBase64);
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
    return { box: mapCropBoxToFrame(cropBox, crop.rect, img), usage };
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

  const img = decodeFrame(hdJpegBase64);
  if (!img) return { boxes, usage: null, changed: false };

  const results = await Promise.all(
    refinable.map((t) => refineOne(resolved, img, t, coarse.get(t.id)!)),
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
