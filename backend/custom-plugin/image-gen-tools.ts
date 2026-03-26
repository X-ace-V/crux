// custom-plugin/image-gen-tools.ts
// Image generation tool using Gemini 3.1 Flash Image Preview
// Available when GEMINI_API_KEY is configured (gated in custom-tools.ts)
// Saves generated image to a temp file and returns the path
// (avoids sending large base64 data through the SDK event stream)

import { z } from 'zod';
import { createLogger } from '../utils/logger.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';

const log = createLogger('IMAGE_GEN');

const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-image-preview';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const imageGenTools = {
  generate_image: {
    description: `Generate an image from a text description using AI.
Use this tool when the user asks you to create, generate, draw, or design an image, illustration, artwork, logo concept, diagram, or any visual content.
Provide a detailed, descriptive prompt for best results. Include style, colors, composition, mood, and subject details.
IMPORTANT: The generated image is automatically displayed as a visual card in the chat. Do NOT try to embed, link, or reference the image in your response text using markdown image syntax (![]()), URLs, or file paths. Simply describe what was generated in plain text.`,
    args: {
      prompt: z.string().describe('Detailed description of the image to generate. Be specific about style, subject, colors, composition, and mood.'),
      aspect_ratio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional().describe('Aspect ratio of the generated image (default: 1:1)'),
    },
    async execute(args: {
      prompt: string;
      aspect_ratio?: string;
    }) {
      const { prompt, aspect_ratio = '1:1' } = args;
      const apiKey = process.env.GEMINI_API_KEY;

      if (!apiKey) {
        log.warn('GEMINI_API_KEY not available for image generation');
        return JSON.stringify({
          success: false,
          warning: 'Image generation is only available with a Gemini API key.',
        });
      }

      log.info(`Generating image: "${prompt.substring(0, 80)}..." (${aspect_ratio})`);

      try {
        const url = `${GEMINI_API_BASE}/${GEMINI_IMAGE_MODEL}:generateContent?key=${apiKey}`;

        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [{ text: `Generate an image: ${prompt}` }],
            }],
            generationConfig: {
              responseModalities: ['TEXT', 'IMAGE'],
              responseMimeType: 'text/plain',
            },
          }),
        });

        if (!response.ok) {
          const errText = await response.text();
          log.error(`Gemini Image API error (${response.status}):`, errText);

          if (response.status === 400 && errText.includes('SAFETY')) {
            return JSON.stringify({
              success: false,
              error: 'Image generation was blocked by safety filters. Please try a different prompt.',
            });
          }

          return JSON.stringify({
            success: false,
            error: `Image generation failed (status ${response.status}).`,
          });
        }

        const data = await response.json() as Record<string, any>;

        if (data.promptFeedback?.blockReason) {
          log.warn(`Prompt blocked: ${data.promptFeedback.blockReason}`);
          return JSON.stringify({
            success: false,
            error: 'Image generation was blocked by safety filters. Please try a different prompt.',
          });
        }

        // Extract image and text from response parts
        const parts = data.candidates?.[0]?.content?.parts || [];
        let imageBase64 = '';
        let imageMimeType = 'image/png';
        let responseText = '';

        for (const part of parts) {
          if (part.inlineData) {
            imageBase64 = part.inlineData.data;
            imageMimeType = part.inlineData.mimeType || 'image/png';
          }
          if (part.text) {
            responseText += part.text;
          }
        }

        if (!imageBase64) {
          log.warn('No image data in Gemini response');
          return JSON.stringify({
            success: false,
            error: 'No image was generated. The model may not have been able to create this image. Try rephrasing your prompt.',
          });
        }

        // Save image to temp file instead of returning base64 through event stream
        const ext = imageMimeType === 'image/jpeg' ? '.jpg' : '.png';
        const tempFileName = `crux-imagegen-${randomUUID()}${ext}`;
        const tempPath = path.join(os.tmpdir(), tempFileName);
        const buffer = Buffer.from(imageBase64, 'base64');
        fs.writeFileSync(tempPath, buffer);

        log.info(`Image saved to temp: ${tempPath} (${imageMimeType}, ${Math.round(buffer.length / 1024)}KB)`);

        return JSON.stringify({
          success: true,
          tempPath: tempPath,
          mimeType: imageMimeType,
          prompt: prompt,
          aspectRatio: aspect_ratio,
          responseText: responseText,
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
