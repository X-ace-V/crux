// opencode-plugin/image-tools.ts
// Image analysis tools for the OpenCode agent

import { z } from 'zod';

const geminiKey = process.env.GEMINI_API_KEY;

/**
 * Image analysis tools for OpenCode plugin
 */
export const imageTools = {
  analyze_image: {
    description: `Analyze an image from a FILE PATH or WEB URL only.

IMPORTANT: Do NOT use this tool if an image was attached/uploaded directly in the user's message!
Images attached to messages are already visible to you - just describe them directly without calling this tool.

Only use this tool when:
- User references a local file path (e.g., "./screenshot.png", "/home/user/image.jpg")
- User provides a web URL (e.g., "https://example.com/image.png")
- User asks you to analyze an image that exists in the project directory

Do NOT use this tool when:
- An image was uploaded/attached with the user's message (you can see it directly)
- You're asked about an image that's already in the conversation context`,
    args: {
      source: z
        .string()
        .describe('Image source: file path OR web URL only (NOT for inline/attached images)'),
      prompt: z
        .string()
        .optional()
        .describe('Specific question about the image (default: general analysis)'),
    },
    async execute(
      args: { source: string; prompt?: string },
      context: { directory?: string; worktree?: string }
    ) {
      const { source, prompt } = args;

      if (!source || source.trim() === '') {
        return 'Error: Image source is required';
      }

      if (!geminiKey) {
        return 'Error: GEMINI_API_KEY not set';
      }

      // Reject hallucinated/internal URLs
      if (
        source.includes('gemini.google.com/api/') ||
        source.includes('generativelanguage.googleapis.com') ||
        source.includes('googleusercontent.com')
      ) {
        return 'Error: This appears to be an internal/temporary URL. If an image was attached to the message, please analyze it directly without using this tool - you can already see it.';
      }

      try {
        let imageData: string;
        let mimeType = 'image/png';

        // Detect source type and convert to base64
        if (source.startsWith('http://') || source.startsWith('https://')) {
          // URL - fetch and convert
          const res = await fetch(source);
          if (!res.ok) {
            return `Error: Failed to fetch image (${res.status} ${res.statusText}). If the image was attached to your message, I can see it directly - please just ask about the image without using this tool.`;
          }

          const contentType = res.headers.get('content-type') || '';
          if (!contentType.includes('image/')) {
            return `Error: URL does not point to an image (got: ${contentType})`;
          }

          mimeType = contentType.split(';')[0];
          const buffer = await res.arrayBuffer();
          imageData = Buffer.from(buffer).toString('base64');
        } else if (
          source.startsWith('/') ||
          source.startsWith('./') ||
          source.startsWith('../') ||
          source.match(/^[a-zA-Z]:\\/) ||
          source.match(/\.(png|jpg|jpeg|gif|webp|bmp|svg)$/i)
        ) {
          // File path - read and convert
          const fs = await import('fs/promises');
          const path = await import('path');

          // Resolve relative paths using context.directory if available
          let filePath = source;
          if (!path.isAbsolute(source) && context?.directory) {
            filePath = path.resolve(context.directory, source);
          }

          // Check if file exists
          try {
            await fs.access(filePath);
          } catch {
            return `Error: File not found: ${filePath}`;
          }

          // Detect mime type from extension
          const ext = path.extname(filePath).toLowerCase();
          const mimeTypes: Record<string, string> = {
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.gif': 'image/gif',
            '.webp': 'image/webp',
            '.bmp': 'image/bmp',
            '.svg': 'image/svg+xml',
          };
          mimeType = mimeTypes[ext] || 'image/png';

          const fileBuffer = await fs.readFile(filePath);
          imageData = fileBuffer.toString('base64');
        } else if (source.length > 200 && /^[A-Za-z0-9+/=]+$/.test(source.replace(/\s/g, ''))) {
          // Looks like base64 - use directly
          imageData = source.replace(/\s/g, '');
        } else if (source.startsWith('data:image/')) {
          // Data URL - extract base64
          const matches = source.match(/^data:(image\/\w+);base64,(.+)$/);
          if (!matches) {
            return 'Error: Invalid data URL format';
          }
          mimeType = matches[1];
          imageData = matches[2];
        } else {
          return `Error: Could not determine source type. Provide a file path or URL. If the image was attached to the message, you can already see it - describe it directly without using this tool.`;
        }

        // Analyze with Gemini
        const analysisPrompt =
          prompt ||
          'Analyze this image in detail. Describe what you see, including any text, UI elements, diagrams, or notable features.';

        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { inline_data: { mime_type: mimeType, data: imageData } },
                    { text: analysisPrompt },
                  ],
                },
              ],
            }),
          }
        );

        if (!res.ok) {
          const error = await res.text();
          return `Error: Gemini API failed (${res.status}): ${error}`;
        }

        const data = await res.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

        return text || 'No analysis generated';
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        console.error('[ANALYZE_IMAGE] Error:', msg);
        return `Analysis failed: ${msg}`;
      }
    },
  },
};
