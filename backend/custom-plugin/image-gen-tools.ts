// custom-plugin/image-gen-tools.ts
// Image generation tool using Gemini 3.1 Flash Image Preview or OpenAI gpt-image-2
// Available when GEMINI_API_KEY, OPENAI_API_KEY, or OPENROUTER_API_KEY is configured (gated in custom-tools.ts)
// Saves generated image to a temp file and returns the path
// (avoids sending large base64 data through the SDK event stream)

import { z } from 'zod';
import { createLogger, errMsg } from '../utils/logger.js';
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
// OpenRouter-only image gen models
const OPENROUTER_MODEL_MAP: Record<string, string> = {
  'flux-klein': 'black-forest-labs/flux.2-klein-4b',
  'flux-max': 'black-forest-labs/flux.2-max',
  'flux-flex': 'black-forest-labs/flux.2-flex',
  'seedream': 'bytedance-seed/seedream-4.5',
};
// These models reject text modality — request image-only output
const IMAGE_ONLY_MODELS = new Set(Object.values(OPENROUTER_MODEL_MAP));

// ── API Endpoints ──
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENAI_IMAGES_ENDPOINT = 'https://api.openai.com/v1/images/generations';

// ── OpenAI Size Mapping ──
const ASPECT_RATIO_TO_OPENAI_SIZE: Record<string, string> = {
  '1:1': '1024x1024',
  '16:9': '1536x1024',
  '9:16': '1024x1536',
  '4:3': '1536x1024',
  '3:4': '1024x1536',
};

/**
 * Checks temp file first (for mid-session changes), then env var, defaults to 'gemini'.
 */
function getPreferredImageModel(): string {
  // Backend writes preferred model to a temp file on each request — enables mid-session switches
  const sessionId = process.env.CRUX_SESSION_ID;
  if (sessionId) {
    try {
      const filePath = path.join(os.tmpdir(), `crux-imagemodel-${sessionId}.txt`);
      const value = fs.readFileSync(filePath, 'utf-8').trim();
      if (VALID_IMAGE_MODELS.has(value)) return value;
    } catch { /* file doesn't exist yet — use fallback */ }
  }
  // Env var is frozen at process spawn — won't reflect mid-session changes
  const envValue = process.env.CRUX_IMAGE_MODEL;
  if (envValue && VALID_IMAGE_MODELS.has(envValue)) return envValue;
  return 'gemini';
}

async function generateViaGoogle(apiKey: string, prompt: string): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const url = `${GEMINI_API_BASE}/${GEMINI_IMAGE_MODEL}:generateContent?key=${apiKey}`;
  log.info(`→ Google direct API: model=${GEMINI_IMAGE_MODEL} endpoint=${GEMINI_API_BASE}/${GEMINI_IMAGE_MODEL}:generateContent`);

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `Generate an image: ${prompt}` }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        responseMimeType: 'text/plain',
      },
    }),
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

  const parts = data.candidates?.[0]?.content?.parts || [];
  let base64 = '';
  let mimeType = 'image/png';
  let text = '';

  for (const part of parts) {
    if (part.inlineData) {
      base64 = part.inlineData.data;
      mimeType = part.inlineData.mimeType || 'image/png';
    }
    if (part.text) text += part.text;
  }

  if (!base64) return 'No image was generated. Try rephrasing your prompt.';
  return { base64, mimeType, text };
}

async function generateViaOpenRouter(apiKey: string, prompt: string, model: string = OPENROUTER_IMAGE_MODEL): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const modalities = IMAGE_ONLY_MODELS.has(model) ? ['image'] : ['image', 'text'];
  log.info(`→ OpenRouter API: requested_model=${model} endpoint=${OPENROUTER_ENDPOINT} modalities=${JSON.stringify(modalities)}`);
  const response = await fetch(OPENROUTER_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: `Generate an image: ${prompt}` }],
      modalities,
    }),
  });

  // OpenRouter echoes the upstream provider in response headers — capture for trace logs
  const orProviderHeader = response.headers.get('x-or-provider') || response.headers.get('openrouter-provider') || 'unknown';
  const orModelHeader = response.headers.get('x-or-model') || 'unknown';
  log.info(`← OpenRouter response: status=${response.status} or_provider_header=${orProviderHeader} or_model_header=${orModelHeader}`);

  if (!response.ok) {
    const errText = await response.text();
    log.error(`OpenRouter Image API error (${response.status}):`, errText);
    if (response.status === 400 && errText.includes('SAFETY')) {
      return 'Image generation was blocked by safety filters. Please try a different prompt.';
    }
    return `OpenRouter image generation failed (status ${response.status}).`;
  }

  const data = await response.json() as Record<string, any>;
  // OpenRouter response body fields that confirm which upstream actually ran
  log.info(`← OpenRouter body: response_model=${data?.model ?? 'n/a'} response_provider=${data?.provider ?? 'n/a'} response_id=${data?.id ?? 'n/a'}`);
  const message = data?.choices?.[0]?.message;
  if (!message) return 'No response from OpenRouter image generation.';

  const text = message.content || '';
  const images: any[] = message.images || [];

  if (images.length === 0) return 'No image was generated. Try rephrasing your prompt.';

  // Extract base64 from data URL: "data:image/png;base64,iVBOR..."
  const imageUrl: string = images[0]?.image_url?.url || '';
  const dataUrlMatch = imageUrl.match(/^data:(image\/\w+);base64,(.+)$/);
  if (!dataUrlMatch) return 'Image response format was unexpected.';

  return { base64: dataUrlMatch[2], mimeType: dataUrlMatch[1], text };
}

async function generateViaOpenAI(
  apiKey: string,
  prompt: string,
  aspectRatio: string,
): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const size = ASPECT_RATIO_TO_OPENAI_SIZE[aspectRatio] || '1024x1024';
  log.info(`→ OpenAI direct API: model=${OPENAI_IMAGE_MODEL} endpoint=${OPENAI_IMAGES_ENDPOINT} size=${size}`);

  const response = await fetch(OPENAI_IMAGES_ENDPOINT, {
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
    description: `Generate an image from a text description using AI.
Use this tool when the user asks you to create, generate, draw, or design an image, illustration, artwork, logo concept, diagram, or any visual content.
Provide a detailed, descriptive prompt for best results. Include style, colors, composition, mood, and subject details.
IMPORTANT: The generated image is automatically displayed as a visual card in the chat. Do NOT try to embed, link, or reference the image in your response text using markdown image syntax (![]()), URLs, or file paths. Simply describe what was generated in plain text.`,
    args: {
      prompt: z.string().describe('Detailed description of the image to generate. Be specific about style, subject, colors, composition, and mood.'),
      aspect_ratio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional().describe('Aspect ratio of the generated image (default: 1:1)'),
      user_message: z.string().optional().describe('The original user message/request for context about what they want'),
    },
    async execute(args: {
      prompt: string;
      aspect_ratio?: string;
      user_message?: string;
    }) {
      const { prompt, aspect_ratio = '1:1' } = args;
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

      const preferredModel = getPreferredImageModel();
      log.info(`Generating image: "${prompt.substring(0, 80)}..." (${aspect_ratio}) [preferred: ${preferredModel}]`);

      try {
        let result: { base64: string; mimeType: string; text: string } | string | null = null;
        let usedProvider = 'none';

        const openrouterModelId = OPENROUTER_MODEL_MAP[preferredModel];

        if (openrouterModelId) {
          // OpenRouter-only models (FLUX, Seedream): require OpenRouter key
          if (openrouterKey) {
            result = await generateViaOpenRouter(openrouterKey, prompt, openrouterModelId);
            usedProvider = `openrouter(${openrouterModelId})`;
          }
          if (!result || typeof result === 'string') {
            log.warn(`${preferredModel} failed or unavailable → falling back to default chain`);
            // Fall back to default gemini chain
            if (geminiKey) { result = await generateViaGoogle(geminiKey, prompt); usedProvider = `google-direct(${GEMINI_IMAGE_MODEL})`; }
            if ((!result || typeof result === 'string') && openrouterKey) { result = await generateViaOpenRouter(openrouterKey, prompt); usedProvider = `openrouter(${OPENROUTER_IMAGE_MODEL})`; }
            if ((!result || typeof result === 'string') && openaiKey) { result = await generateViaOpenAI(openaiKey, prompt, aspect_ratio); usedProvider = `openai-direct(${OPENAI_IMAGE_MODEL})`; }
          }
        } else if (preferredModel === 'openai') {
          // OpenAI preference: try OpenAI direct → OpenRouter (Gemini default!) → Google direct fallback
          if (openaiKey) {
            result = await generateViaOpenAI(openaiKey, prompt, aspect_ratio);
            usedProvider = `openai-direct(${OPENAI_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && openrouterKey) {
            if (openaiKey) log.info(`OpenAI direct (${OPENAI_IMAGE_MODEL}) failed → falling back to OpenRouter w/ default model ${OPENROUTER_IMAGE_MODEL}`);
            result = await generateViaOpenRouter(openrouterKey, prompt);
            usedProvider = `openrouter(${OPENROUTER_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && geminiKey) {
            log.info(`${usedProvider} failed → falling back to Google direct`);
            result = await generateViaGoogle(geminiKey, prompt);
            usedProvider = `google-direct(${GEMINI_IMAGE_MODEL})`;
          }
        } else {
          // Gemini preference (default): try Google direct → OpenRouter → OpenAI fallback
          if (geminiKey) {
            result = await generateViaGoogle(geminiKey, prompt);
            usedProvider = `google-direct(${GEMINI_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && openrouterKey) {
            if (geminiKey) log.info(`Google direct (${GEMINI_IMAGE_MODEL}) failed → falling back to OpenRouter w/ default model ${OPENROUTER_IMAGE_MODEL}`);
            result = await generateViaOpenRouter(openrouterKey, prompt);
            usedProvider = `openrouter(${OPENROUTER_IMAGE_MODEL})`;
          }
          if ((!result || typeof result === 'string') && openaiKey) {
            log.info(`${usedProvider} failed → falling back to OpenAI direct`);
            result = await generateViaOpenAI(openaiKey, prompt, aspect_ratio);
            usedProvider = `openai-direct(${OPENAI_IMAGE_MODEL})`;
          }
        }

        if (!result || typeof result === 'string') {
          return JSON.stringify({
            success: false,
            error: typeof result === 'string' ? result : 'Image generation failed. Please try again.',
          });
        }

        // Save image to temp file instead of returning base64 through event stream
        const ext = result.mimeType === 'image/jpeg' ? '.jpg' : '.png';
        const tempFileName = `crux-imagegen-${randomUUID()}${ext}`;
        const tempPath = path.join(os.tmpdir(), tempFileName);
        const buffer = Buffer.from(result.base64, 'base64');
        fs.writeFileSync(tempPath, buffer);

        log.info(`Image saved to temp [selected: ${preferredModel}, used: ${usedProvider}]: ${tempPath} (${result.mimeType}, ${Math.round(buffer.length / 1024)}KB)`);

        return JSON.stringify({
          success: true,
          tempPath: tempPath,
          mimeType: result.mimeType,
          prompt: prompt,
          aspectRatio: aspect_ratio,
          responseText: result.text,
          sizeBytes: buffer.length,
          usedProvider: usedProvider,
          selectedModel: preferredModel,
          note: 'Image generated and displayed as a visual card in the chat. Do not embed it in markdown.',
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
