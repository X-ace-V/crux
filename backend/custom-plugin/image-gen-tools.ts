// custom-plugin/image-gen-tools.ts
// Image generation tool using Gemini 3.1 Flash Image Preview
// Available when GEMINI_API_KEY or OPENROUTER_API_KEY is configured (gated in custom-tools.ts)
// Saves generated image to a temp file and returns the path
// (avoids sending large base64 data through the SDK event stream)

import { z } from 'zod';
import { createLogger } from '../utils/logger.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';

const log = createLogger('IMAGE_GEN');

// Same model on both providers
const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-image-preview';
const OPENROUTER_IMAGE_MODEL = 'google/gemini-3.1-flash-image-preview';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

/**
 * Generate image via Google Gemini direct API.
 */
async function generateViaGoogle(apiKey: string, prompt: string): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const url = `${GEMINI_API_BASE}/${GEMINI_IMAGE_MODEL}:generateContent?key=${apiKey}`;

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

/**
 * Generate image via OpenRouter API.
 */
async function generateViaOpenRouter(apiKey: string, prompt: string): Promise<{ base64: string; mimeType: string; text: string } | string> {
  const response = await fetch(OPENROUTER_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: OPENROUTER_IMAGE_MODEL,
      messages: [{ role: 'user', content: `Generate an image: ${prompt}` }],
      modalities: ['image', 'text'],
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    log.error(`OpenRouter Image API error (${response.status}):`, errText);
    if (response.status === 400 && errText.includes('SAFETY')) {
      return 'Image generation was blocked by safety filters. Please try a different prompt.';
    }
    return `OpenRouter image generation failed (status ${response.status}).`;
  }

  const data = await response.json() as Record<string, any>;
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
      const openrouterKey = process.env.OPENROUTER_API_KEY;

      if (!geminiKey && !openrouterKey) {
        log.warn('No API key available for image generation');
        return JSON.stringify({
          success: false,
          warning: 'Image generation requires a Google or OpenRouter API key.',
        });
      }

      log.info(`Generating image: "${prompt.substring(0, 80)}..." (${aspect_ratio})`);

      try {
        let result: { base64: string; mimeType: string; text: string } | string | null = null;
        let usedProvider = 'none';

        // Try Google direct first (native endpoint), then OpenRouter fallback
        if (geminiKey) {
          result = await generateViaGoogle(geminiKey, prompt);
          usedProvider = 'google';
        }

        if ((!result || typeof result === 'string') && openrouterKey) {
          if (geminiKey) log.info('Google image gen failed → falling back to OpenRouter');
          result = await generateViaOpenRouter(openrouterKey, prompt);
          usedProvider = 'openrouter';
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

        log.info(`Image saved to temp via ${usedProvider}: ${tempPath} (${result.mimeType}, ${Math.round(buffer.length / 1024)}KB)`);

        return JSON.stringify({
          success: true,
          tempPath: tempPath,
          mimeType: result.mimeType,
          prompt: prompt,
          aspectRatio: aspect_ratio,
          responseText: result.text,
          sizeBytes: buffer.length,
          note: 'Image generated and displayed as a visual card in the chat. Do not embed it in markdown.',
        });
      } catch (err: any) {
        log.error('Image generation error:', err?.message || err);
        return JSON.stringify({
          success: false,
          error: `Image generation failed: ${err?.message || 'Unknown error'}`,
        });
      }
    },
  },
};
