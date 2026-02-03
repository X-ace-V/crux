// opencode-plugin/openwork-tools.ts
import type { Plugin } from '@opencode-ai/plugin';
import { tavily } from '@tavily/core';
import { z } from 'zod';

export const OpenWorkToolsPlugin: Plugin = async () => {
  const tavilyKey = process.env.TAVILY_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (!tavilyKey) {
    console.warn('[OPENWORK PLUGIN] TAVILY_API_KEY not set - web_search tool disabled');
  }

  if (!geminiKey) {
    console.warn('[OPENWORK PLUGIN] GEMINI_API_KEY not set - analyze_image tool disabled');
  }

  const tvly = tavilyKey ? tavily({ apiKey: tavilyKey }) : null;

  return {
    tool: {
      // Web Search Tool
      web_search: {
        description: `Search the web for current information, news, documentation, or answers to questions.
Returns relevant URLs with titles and snippets.
After getting results, use the built-in webfetch tool to retrieve full content from specific URLs if needed.`,
        args: {
          query: z.string().describe('The search query'),
          max_results: z
            .number()
            .min(1)
            .max(10)
            .optional()
            .describe('Maximum number of results (1-10, default: 5)'),
          search_depth: z
            .enum(['basic', 'advanced'])
            .optional()
            .describe('Search depth - use "advanced" for complex queries'),
          topic: z
            .enum(['general', 'news'])
            .optional()
            .describe('Topic filter - use "news" for recent events'),
        },
        async execute(args: {
          query: string;
          max_results?: number;
          search_depth?: 'basic' | 'advanced';
          topic?: 'general' | 'news';
        }) {
          if (!tvly) {
            return 'Error: TAVILY_API_KEY not set - web search unavailable';
          }

          try {
            const results = await tvly.search(args.query, {
              maxResults: args.max_results || 5,
              searchDepth: args.search_depth || 'basic',
              topic: args.topic || 'general',
              includeAnswer: true,
            });

            if (!results.results || results.results.length === 0) {
              return `No results found for: "${args.query}"`;
            }

            const formatted = results.results
              .map(
                (r, i) =>
                  `[${i + 1}] ${r.title}\n    URL: ${r.url}\n    ${r.content || 'No snippet available'}`
              )
              .join('\n\n');

            let output = '';

            if (results.answer) {
              output += `Quick Answer: ${results.answer}\n\n`;
            }

            output += `Search Results:\n${formatted}`;
            output += `\n\n---\nTip: Use the webfetch tool with any URL above to get full page content.`;

            return output;
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            console.error('[WEB_SEARCH] Error:', message);
            return `Search failed: ${message}`;
          }
        },
      },

      // Image Analysis Tool
      analyze_image: {
        description: `Analyze any image and describe its contents.

Accepts:
- File path: Local image file (e.g., "./screenshot.png", "/home/user/image.jpg")
- URL: Web image (e.g., "https://example.com/image.png")
- Base64: Raw base64 string (already encoded)

Use this to understand diagrams, screenshots, UI mockups, charts, or any visual content.`,
        args: {
          source: z
            .string()
            .describe('Image source: file path, URL, or base64 string'),
          prompt: z
            .string()
            .optional()
            .describe('Specific question about the image (default: general analysis)'),
        },
        async execute(args: { source: string; prompt?: string }, context: { directory?: string; worktree?: string }) {
          const { source, prompt } = args;

          if (!source || source.trim() === '') {
            return 'Error: Image source is required';
          }

          if (!geminiKey) {
            return 'Error: GEMINI_API_KEY not set';
          }

          try {
            let imageData: string;
            let mimeType = 'image/png';

            // Detect source type and convert to base64
            if (source.startsWith('http://') || source.startsWith('https://')) {
              // URL - fetch and convert
              const res = await fetch(source);
              if (!res.ok) {
                return `Error: Failed to fetch image (${res.status} ${res.statusText})`;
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
              return `Error: Could not determine source type. Provide a file path, URL, or base64 string.`;
            }

            // Analyze with Gemini
            const analysisPrompt = prompt || 'Analyze this image in detail. Describe what you see, including any text, UI elements, diagrams, or notable features.';

            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{
                    parts: [
                      { inline_data: { mime_type: mimeType, data: imageData } },
                      { text: analysisPrompt }
                    ]
                  }]
                })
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
    },
  };
};

export default OpenWorkToolsPlugin;