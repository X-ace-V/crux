// custom-plugin/image-gen-tools.ts
// Image generation + editing tool. Supports text-to-image AND image-input
// flows (edit a prior generation, transform a user upload, combine multiple
// references). Available when GEMINI_API_KEY, OPENAI_API_KEY, or
// OPENROUTER_API_KEY is configured (gated in custom-tools.ts).
//
// Result image is written to a temp file keyed by imageId (UUID generated
// here). The same imageId is returned in the tool result, so the LLM has a
// stable handle to pass back as `input_image_ids` on follow-up turns.

import { z } from 'zod';
import { createLogger, errMsg } from '../utils/logger.js';
import { getUserPaths } from '../config.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';

const log = createLogger('IMAGE_GEN');

// ── Model Preference ──
const VALID_IMAGE_MODELS = new Set([
  'gemini', 'openai', 'flux-klein', 'flux-max', 'flux-flex', 'seedream',
]);

// ── Model IDs ──
const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-image-preview';
const OPENROUTER_IMAGE_MODEL = 'google/gemini-3.1-flash-image-preview';
const OPENAI_IMAGE_MODEL = 'gpt-image-1.5';

// ── Model Routing ──
const OPENROUTER_MODEL_MAP: Record<string, string> = {
  'flux-klein': 'black-forest-labs/flux.2-klein-4b',
  'flux-max': 'black-forest-labs/flux.2-max',
  'flux-flex': 'black-forest-labs/flux.2-flex',
  'seedream': 'bytedance-seed/seedream-4.5',
};
const IMAGE_ONLY_MODELS = new Set(Object.values(OPENROUTER_MODEL_MAP));

// ── API Endpoints ──
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENAI_IMAGES_GENERATIONS_ENDPOINT = 'https://api.openai.com/v1/images/generations';
const OPENAI_IMAGES_EDITS_ENDPOINT = 'https://api.openai.com/v1/images/edits';

// ── OpenAI Size Mapping ──
const ASPECT_RATIO_TO_OPENAI_SIZE: Record<string, string> = {
  '1:1': '1024x1024',
  '16:9': '1536x1024',
  '9:16': '1024x1536',
  '4:3': '1536x1024',
  '3:4': '1024x1536',
};

// ── Image Input Resolution ──
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

interface InputImage {
  id: string;
  filePath: string;
  base64: string;
  mimeType: string;
}

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Resolves an imageId to an absolute file path by searching the user's
 * uploads + image_generated dirs. Returns null if not found. Falls back
 * silently when CRUX_USERNAME is not set (e.g. older opencode harness).
 */
function findImageFileById(id: string): string | null {
  const username = process.env.CRUX_USERNAME;
  if (!username) {
    log.warn(`Cannot resolve image_id ${id}: CRUX_USERNAME not set in plugin env`);
    return null;
  }

  // Reject anything that doesn't look like a UUID/short id — guards against
  // path traversal in case a model passes "../foo" instead of an actual id.
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    log.warn(`Rejecting suspicious image_id: ${id}`);
    return null;
  }

  const { uploadsPath, imageGeneratedPath } = getUserPaths(username);
  const dirs = [uploadsPath, imageGeneratedPath];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const ext of IMAGE_EXTENSIONS) {
      const candidate = path.join(dir, `${id}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

async function loadInputImages(ids: string[]): Promise<{ images: InputImage[]; missing: string[] }> {
  const images: InputImage[] = [];
  const missing: string[] = [];

  for (const id of ids) {
    const filePath = findImageFileById(id);
    if (!filePath) {
      missing.push(id);
      continue;
    }
    try {
      const buffer = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mimeType = EXT_TO_MIME[ext] || 'image/png';
      images.push({
        id,
        filePath,
        base64: buffer.toString('base64'),
        mimeType,
      });
    } catch (err) {
      log.warn(`Failed to read image ${id} at ${filePath}: ${errMsg(err)}`);
      missing.push(id);
    }
  }

  return { images, missing };
}

function getPreferredImageModel(): string {
  // Backend writes preferred model to a temp file on each request — enables mid-session switches
  const sessionId = process.env.CRUX_SESSION_ID;
  if (sessionId) {
    try {
      const filePath = path.join(os.tmpdir(), `crux-imagemodel-${sessionId}.txt`);
      const value = fs.readFileSync(filePath, 'utf-8').trim();
      if (VALID_IMAGE_MODELS.has(value)) return value;
    } catch { /* file doesn't exist yet - use fallback */ }
  }
  // Env var is frozen at process spawn — won't reflect mid-session changes
  const envValue = process.env.CRUX_IMAGE_MODEL;
  if (envValue && VALID_IMAGE_MODELS.has(envValue)) return envValue;
  return 'gemini';
}

// ────────────────────────────────────────────────────────────────────────
// Provider implementations
// ────────────────────────────────────────────────────────────────────────

async function generateViaGoogle(
  apiKey: string,
  prompt: string,
  inputImages: InputImage[],
): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const url = `${GEMINI_API_BASE}/${GEMINI_IMAGE_MODEL}:generateContent?key=${apiKey}`;
  const isEdit = inputImages.length > 0;
  log.info(`→ Google direct: model=${GEMINI_IMAGE_MODEL} mode=${isEdit ? `edit(${inputImages.length}img)` : 'gen'}`);

  // Image parts FIRST, text part last — Gemini's recommended ordering for
  // editing/composing tasks. Use the prompt verbatim when editing so the
  // model treats it as an instruction over the inputs, not a fresh gen.
  const parts: any[] = inputImages.map(img => ({
    inlineData: { mimeType: img.mimeType, data: img.base64 },
  }));
  parts.push({ text: isEdit ? prompt : `Generate an image: ${prompt}` });

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        responseMimeType: 'text/plain',
      },
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text();
    log.error(`Google Image API error (${response.status}):`, errText);
    if (response.status === 400 && errText.includes('SAFETY')) {
      return 'Image generation was blocked by safety filters. Please try a different prompt.';
    }
    return `Google image generation failed (status ${response.status}).`;
  }

  const data = await response.json() as Record<string, any>;
  if (data.promptFeedback?.blockReason) {
    return 'Image generation was blocked by safety filters. Please try a different prompt.';
  }

  const respParts = data.candidates?.[0]?.content?.parts || [];
  let base64 = '';
  let mimeType = 'image/png';
  let text = '';

  for (const part of respParts) {
    if (part.inlineData) {
      base64 = part.inlineData.data;
      mimeType = part.inlineData.mimeType || 'image/png';
    }
    if (part.text) text += part.text;
  }

  if (!base64) return 'No image was generated. Try rephrasing your prompt.';
  return { base64, mimeType, text };
}

async function generateViaOpenRouter(
  apiKey: string,
  prompt: string,
  inputImages: InputImage[],
  model: string = OPENROUTER_IMAGE_MODEL,
): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const isEdit = inputImages.length > 0;
  const modalities = IMAGE_ONLY_MODELS.has(model) ? ['image'] : ['image', 'text'];
  log.info(`→ OpenRouter: model=${model} mode=${isEdit ? `edit(${inputImages.length}img)` : 'gen'}`);

  // Multimodal user message: image_url parts followed by a text instruction.
  // OpenRouter normalizes to each provider's native shape (Gemini inlineData,
  // FLUX/Seedream image conditioning, etc.).
  let content: any;
  if (isEdit) {
    content = [
      ...inputImages.map(img => ({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
      })),
      { type: 'text', text: prompt },
    ];
  } else {
    content = `Generate an image: ${prompt}`;
  }

  const response = await fetch(OPENROUTER_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content }],
      modalities,
    }),
    signal: AbortSignal.timeout(120000),
  });

  const orProviderHeader = response.headers.get('x-or-provider') || response.headers.get('openrouter-provider') || 'unknown';
  const orModelHeader = response.headers.get('x-or-model') || 'unknown';
  log.info(`← OpenRouter: status=${response.status} or_provider=${orProviderHeader} or_model=${orModelHeader}`);

  if (!response.ok) {
    const errText = await response.text();
    log.error(`OpenRouter Image API error (${response.status}):`, errText);
    if (response.status === 400 && errText.includes('SAFETY')) {
      return 'Image generation was blocked by safety filters. Please try a different prompt.';
    }
    return `OpenRouter image generation failed (status ${response.status}).`;
  }

  const data = await response.json() as Record<string, any>;
  log.info(`← OpenRouter body: response_model=${data?.model ?? 'n/a'} response_provider=${data?.provider ?? 'n/a'}`);
  const message = data?.choices?.[0]?.message;
  if (!message) return 'No response from OpenRouter image generation.';

  const text = message.content || '';
  const images: any[] = message.images || [];

  if (images.length === 0) return 'No image was generated. Try rephrasing your prompt.';

  const imageUrl: string = images[0]?.image_url?.url || '';
  const dataUrlMatch = imageUrl.match(/^data:(image\/\w+);base64,(.+)$/);
  if (!dataUrlMatch) return 'Image response format was unexpected.';

  return { base64: dataUrlMatch[2], mimeType: dataUrlMatch[1], text };
}

async function generateViaOpenAI(
  apiKey: string,
  prompt: string,
  aspectRatio: string,
  inputImages: InputImage[],
): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const isEdit = inputImages.length > 0;
  const size = ASPECT_RATIO_TO_OPENAI_SIZE[aspectRatio] || '1024x1024';

  if (isEdit) {
    // /v1/images/edits — multipart form. Accepts up to 16 reference images
    // via repeated `image[]` fields. No mask = the prompt drives the entire
    // transform of the input(s).
    log.info(`→ OpenAI edits: model=${OPENAI_IMAGE_MODEL} inputs=${inputImages.length} size=${size}`);
    const form = new FormData();
    form.append('model', OPENAI_IMAGE_MODEL);
    form.append('prompt', prompt);
    form.append('n', '1');
    form.append('size', size);
    for (const img of inputImages) {
      const ext = img.mimeType === 'image/jpeg' ? 'jpg' : (img.mimeType.split('/')[1] || 'png');
      const blob = new Blob([Buffer.from(img.base64, 'base64')], { type: img.mimeType });
      form.append('image[]', blob, `${img.id}.${ext}`);
    }

    const response = await fetch(OPENAI_IMAGES_EDITS_ENDPOINT, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(120000),
    });

    if (!response.ok) {
      const errText = await response.text();
      log.error(`OpenAI edits API error (${response.status}):`, errText);
      if (response.status === 400 && (errText.includes('safety') || errText.includes('content_policy'))) {
        return 'Image edit was blocked by safety filters. Please try a different prompt.';
      }
      return `OpenAI image edit failed (status ${response.status}).`;
    }

    const data = await response.json() as Record<string, any>;
    const imageData = data?.data?.[0];
    if (!imageData?.b64_json) return 'No image was generated. Try rephrasing your prompt.';
    return {
      base64: imageData.b64_json,
      mimeType: 'image/png',
      text: imageData.revised_prompt || '',
    };
  }

  log.info(`→ OpenAI generations: model=${OPENAI_IMAGE_MODEL} size=${size}`);
  const response = await fetch(OPENAI_IMAGES_GENERATIONS_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: OPENAI_IMAGE_MODEL,
      prompt,
      n: 1,
      size,
      output_format: 'png',
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text();
    log.error(`OpenAI Image API error (${response.status}):`, errText);
    if (response.status === 400 && (errText.includes('safety') || errText.includes('content_policy'))) {
      return 'Image generation was blocked by safety filters. Please try a different prompt.';
    }
    return `OpenAI image generation failed (status ${response.status}).`;
  }

  const data = await response.json() as Record<string, any>;
  const imageData = data?.data?.[0];
  if (!imageData?.b64_json) return 'No image was generated. Try rephrasing your prompt.';

  return {
    base64: imageData.b64_json,
    mimeType: 'image/png',
    text: imageData.revised_prompt || '',
  };
}

export const imageGenTools = {
  generate_image: {
    description: `Generate or edit an image using AI.

GENERATION (no input_image_ids): produces a new image from your text prompt.
Use when the user asks to create, draw, or design something from scratch.

EDITING / REFERENCE-BASED (input_image_ids set): transforms or composes the
provided images according to the prompt. Use when the user wants to:
  • modify an image you already generated this session ("make the sky pink",
    "add a cat", "remove the watermark")
  • use an uploaded image as reference ("generate one like this", "make a
    poster from this photo")
  • combine multiple images ("merge these two", "put the subject of image A
    into the scene of image B")

Image IDs come from two places:
  1. The user's uploaded images - surfaced in the prompt context as
     "[image_id: <uuid>]" lines.
  2. Previous generate_image tool results - the "imageId" field in the
     returned JSON of an earlier turn.
Pass them as a string array. Up to ~16 inputs per call.

Provide a detailed prompt for best results - describe style, colors,
composition, and the specific change you want for edits. The result image is
displayed automatically as a visual card; do NOT embed/link it in your reply
text using markdown image syntax (![]()), URLs, or file paths. Just describe
what was generated/changed in plain text.`,
    args: {
      prompt: z.string().describe(
        'Detailed description of the image (or, when input_image_ids is set, the edit/transform instruction). Be specific about subject, style, colors, composition, and mood.'
      ),
      aspect_ratio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional().describe(
        'Aspect ratio for the output (default: 1:1). When editing, the source aspect is usually preserved by the model regardless of this field - only set it if the user explicitly asks to reframe.'
      ),
      input_image_ids: z.array(z.string()).optional().describe(
        'IDs of input images to edit, transform, or use as reference. Get these from "[image_id: ...]" markers in the user prompt (uploaded images) or from the "imageId" field of a previous generate_image result. Omit for pure text-to-image generation.'
      ),
      user_message: z.string().optional().describe(
        'The original user message/request for context about what they want.'
      ),
    },
    async execute(args: {
      prompt: string;
      aspect_ratio?: string;
      input_image_ids?: string[];
      user_message?: string;
    }) {
      const { prompt, aspect_ratio = '1:1', input_image_ids = [] } = args;
      const geminiKey = process.env.GEMINI_API_KEY;
      const openaiKey = process.env.OPENAI_API_KEY;
      const openrouterKey = process.env.OPENROUTER_API_KEY;

      if (!geminiKey && !openaiKey && !openrouterKey) {
        log.warn('No API key available for image generation');
        return JSON.stringify({
          success: false,
          warning: 'Image generation requires a Google, OpenAI, or OpenRouter API key.',
        });
      }

      // Resolve input image ids → file buffers (server-side; LLM never holds base64).
      let inputImages: InputImage[] = [];
      let missingIds: string[] = [];
      if (input_image_ids.length > 0) {
        const resolved = await loadInputImages(input_image_ids);
        inputImages = resolved.images;
        missingIds = resolved.missing;
        if (inputImages.length === 0) {
          return JSON.stringify({
            success: false,
            error: `Could not resolve any of the provided input_image_ids: ${input_image_ids.join(', ')}. Make sure the IDs are valid (UUIDs from "[image_id: ...]" prompt markers or previous tool imageId fields).`,
            missingIds,
          });
        }
        if (missingIds.length > 0) {
          log.warn(`${missingIds.length}/${input_image_ids.length} input image(s) could not be resolved: ${missingIds.join(', ')}`);
        }
      }

      const preferredModel = getPreferredImageModel();
      const isEdit = inputImages.length > 0;
      log.info(`Image ${isEdit ? 'edit' : 'gen'}: (len=${prompt.length}, ${aspect_ratio}, inputs=${inputImages.length}) [preferred: ${preferredModel}]`);

      // Pre-allocate the result imageId — used as the temp filename and
      // returned to the LLM so follow-up turns can reference it.
      const imageId = randomUUID();

      try {
        let result: { base64: string; mimeType: string; text: string } | string | null = null;
        let usedProvider = 'none';

        const openrouterModelId = OPENROUTER_MODEL_MAP[preferredModel];

        if (openrouterModelId) {
          // OpenRouter-only models (FLUX, Seedream): require OpenRouter key.
          // For edits, FLUX-klein is text-only — fallback to default chain when
          // edit is requested on a model that can't handle image inputs.
          if (openrouterKey && !(isEdit && preferredModel === 'flux-klein')) {
            result = await generateViaOpenRouter(openrouterKey, prompt, inputImages, openrouterModelId);
            usedProvider = `openrouter(${openrouterModelId})`;
          }
          if (!result || typeof result === 'string') {
            log.warn(`${preferredModel} failed/unavailable → falling back to default chain`);
            if (geminiKey) { result = await generateViaGoogle(geminiKey, prompt, inputImages); usedProvider = `google-direct(${GEMINI_IMAGE_MODEL})`; }
            if ((!result || typeof result === 'string') && openrouterKey) { result = await generateViaOpenRouter(openrouterKey, prompt, inputImages); usedProvider = `openrouter(${OPENROUTER_IMAGE_MODEL})`; }
            if ((!result || typeof result === 'string') && openaiKey) { result = await generateViaOpenAI(openaiKey, prompt, aspect_ratio, inputImages); usedProvider = `openai-direct(${OPENAI_IMAGE_MODEL})`; }
          }
        } else if (preferredModel === 'openai') {
          if (openaiKey) {
            result = await generateViaOpenAI(openaiKey, prompt, aspect_ratio, inputImages);
            usedProvider = `openai-direct(${OPENAI_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && openrouterKey) {
            if (openaiKey) log.info(`OpenAI direct failed → falling back to OpenRouter (Gemini)`);
            result = await generateViaOpenRouter(openrouterKey, prompt, inputImages);
            usedProvider = `openrouter(${OPENROUTER_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && geminiKey) {
            log.info(`${usedProvider} failed → falling back to Google direct`);
            result = await generateViaGoogle(geminiKey, prompt, inputImages);
            usedProvider = `google-direct(${GEMINI_IMAGE_MODEL})`;
          }
        } else {
          // Gemini preference (default): Google direct → OpenRouter → OpenAI fallback
          if (geminiKey) {
            result = await generateViaGoogle(geminiKey, prompt, inputImages);
            usedProvider = `google-direct(${GEMINI_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && openrouterKey) {
            if (geminiKey) log.info(`Google direct failed → falling back to OpenRouter`);
            result = await generateViaOpenRouter(openrouterKey, prompt, inputImages);
            usedProvider = `openrouter(${OPENROUTER_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && openaiKey) {
            log.info(`${usedProvider} failed → falling back to OpenAI direct`);
            result = await generateViaOpenAI(openaiKey, prompt, aspect_ratio, inputImages);
            usedProvider = `openai-direct(${OPENAI_IMAGE_MODEL})`;
          }
        }

        if (!result || typeof result === 'string') {
          return JSON.stringify({
            success: false,
            error: typeof result === 'string' ? result : 'Image generation failed. Please try again.',
            ...(missingIds.length > 0 ? { missingIds } : {}),
          });
        }

        // Write directly into the session's sandbox dir — the agent's bash can
        // `cp` from this absolute path, channels read from the same location,
        // and persistGeneratedImage later mirrors the file into image_generated/
        // for the long-lived HTTP-served registry. Falls back to tmpdir for the
        // rare case where the spawn lost CRUX_SANDBOX_PATH (older harnesses,
        // boot sessions racing the env wiring) — the listener still consumes it.
        const ext = result.mimeType === 'image/jpeg' ? '.jpg' : '.png';
        const filename = `${imageId}${ext}`;
        const sandboxRoot = process.env.CRUX_SANDBOX_PATH;
        const filePath = sandboxRoot
          ? path.join(sandboxRoot, filename)
          : path.join(os.tmpdir(), `crux-imagegen-${filename}`);
        const buffer = Buffer.from(result.base64, 'base64');
        try { fs.mkdirSync(path.dirname(filePath), { recursive: true }); } catch { /* dir exists */ }
        fs.writeFileSync(filePath, buffer);

        log.info(`Image saved [imageId=${imageId}, selected=${preferredModel}, used=${usedProvider}, mode=${isEdit ? 'edit' : 'gen'}]: ${filePath} (${result.mimeType}, ${Math.round(buffer.length / 1024)}KB)`);

        return JSON.stringify({
          success: true,
          imageId: imageId,
          filePath: filePath,
          mimeType: result.mimeType,
          prompt: prompt,
          aspectRatio: aspect_ratio,
          responseText: result.text,
          sizeBytes: buffer.length,
          usedProvider: usedProvider,
          selectedModel: preferredModel,
          inputImageCount: inputImages.length,
          ...(missingIds.length > 0 ? { missingIds } : {}),
          note: `Image ${isEdit ? 'edited' : 'generated'} and shown as a visual card. The file is at ${filePath} - use that absolute path if you need to cp it elsewhere. To edit this result on a follow-up turn, pass imageId="${imageId}" in input_image_ids. Do not embed it in markdown.`,
        });
      } catch (err: unknown) {
        const msg = errMsg(err);
        log.error(`Image generation error: ${msg}`);
        return JSON.stringify({
          success: false,
          error: `Image generation failed: ${msg}`,
        });
      }
    },
  },
};
