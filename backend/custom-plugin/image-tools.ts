// opencode-plugin/image-tools.ts
// Image analysis tools for the OpenCode agent
// Supports multiple vision-capable providers: Gemini, OpenAI, Anthropic

import { z } from 'zod';

// --- Model config reading ---

interface ModelConfig {
  model: string;
  provider: string;
}

/**
 * Read the user's selected model/provider from config file or env vars.
 * chat.ts writes .crux-model-config.json before each prompt so the plugin
 * always has the latest selection, even if the user switches mid-session.
 */
const readModelConfig = async (directory?: string): Promise<ModelConfig | null> => {
  try {
    const fs = await import('fs/promises');
    const path = await import('path');

    const dirs = [directory, process.cwd()].filter(Boolean) as string[];
    for (const dir of dirs) {
      try {
        const configPath = path.join(dir, '.crux-model-config.json');
        const raw = await fs.readFile(configPath, 'utf-8');
        return JSON.parse(raw) as ModelConfig;
      } catch {
        // Not found in this dir, try next
      }
    }

    // Fallback to env vars (set at server spawn time)
    const model = process.env.CRUX_SELECTED_MODEL;
    const provider = process.env.CRUX_SELECTED_PROVIDER;
    if (model && provider) return { model, provider };

    return null;
  } catch {
    return null;
  }
};

// --- Provider detection & API calls ---

interface VisionProvider {
  name: string;
  available: boolean;
  analyze: (imageBase64: string, mimeType: string, prompt: string) => Promise<string>;
}

const getGeminiProvider = (modelOverride?: string): VisionProvider => {
  const key = process.env.GEMINI_API_KEY;
  return {
    name: 'Gemini',
    available: !!key,
    async analyze(imageBase64, mimeType, prompt) {
      const model = modelOverride || 'gemini-2.5-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { inline_data: { mime_type: mimeType, data: imageBase64 } },
                { text: prompt },
              ],
            }],
          }),
        }
      );
      if (!res.ok) {
        const error = await res.text();
        throw new Error(`Gemini API failed (${res.status}): ${error}`);
      }
      const data = await res.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No analysis generated';
    },
  };
};

const getOpenAIProvider = (modelOverride?: string): VisionProvider => {
  const key = process.env.OPENAI_API_KEY;
  return {
    name: 'OpenAI',
    available: !!key,
    async analyze(imageBase64, mimeType, prompt) {
      const model = modelOverride || 'gpt-4o-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [{
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
              { type: 'text', text: prompt },
            ],
          }],
          max_tokens: 1024,
        }),
      });
      if (!res.ok) {
        const error = await res.text();
        throw new Error(`OpenAI API failed (${res.status}): ${error}`);
      }
      const data = await res.json();
      return data.choices?.[0]?.message?.content || 'No analysis generated';
    },
  };
};

const getAnthropicProvider = (modelOverride?: string): VisionProvider => {
  const key = process.env.ANTHROPIC_API_KEY;
  return {
    name: 'Anthropic',
    available: !!key,
    async analyze(imageBase64, mimeType, prompt) {
      const model = modelOverride || 'claude-haiku-4-5-20251001';
      // Anthropic only supports specific media types
      const supportedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
      const mediaType = supportedTypes.includes(mimeType) ? mimeType : 'image/png';

      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key!,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          messages: [{
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
              { type: 'text', text: prompt },
            ],
          }],
        }),
      });
      if (!res.ok) {
        const error = await res.text();
        throw new Error(`Anthropic API failed (${res.status}): ${error}`);
      }
      const data = await res.json();
      return data.content?.[0]?.text || 'No analysis generated';
    },
  };
};

/**
 * Get the best vision provider — prioritizes the user's selected provider/model,
 * falls back to any available provider with its default model.
 */
const getVisionProvider = (config?: ModelConfig | null): VisionProvider | null => {
  const providerFactories: Record<string, (model?: string) => VisionProvider> = {
    google: getGeminiProvider,
    openai: getOpenAIProvider,
    anthropic: getAnthropicProvider,
  };

  // If user has a selected provider, try that first with their chosen model
  if (config) {
    const factory = providerFactories[config.provider];
    if (factory) {
      const provider = factory(config.model);
      if (provider.available) {
        console.log(`[ANALYZE_IMAGE] Using user's selected model: ${config.provider}/${config.model}`);
        return provider;
      }
    }
  }

  // Fallback: first available provider with its default model
  const providers = [getGeminiProvider(), getOpenAIProvider(), getAnthropicProvider()];
  return providers.find(p => p.available) || null;
};

/**
 * Get names of all available providers (for logging)
 */
export const getAvailableProviderNames = (): string[] => {
  const providers = [getGeminiProvider(), getOpenAIProvider(), getAnthropicProvider()];
  return providers.filter(p => p.available).map(p => p.name);
};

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

      // Read user's selected model/provider for image analysis
      const modelConfig = await readModelConfig(context?.directory);
      const provider = getVisionProvider(modelConfig);
      if (!provider) {
        return 'Error: No vision-capable API key configured. Add an API key for Google, OpenAI, or Anthropic in Settings > Models.';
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

        // Analyze with the best available provider
        const analysisPrompt =
          prompt ||
          'Analyze this image in detail. Describe what you see, including any text, UI elements, diagrams, or notable features.';

        console.log(`[ANALYZE_IMAGE] Using ${provider.name} for analysis`);
        return await provider.analyze(imageData, mimeType, analysisPrompt);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        console.error('[ANALYZE_IMAGE] Error:', msg);
        return `Analysis failed: ${msg}`;
      }
    },
  },
};
