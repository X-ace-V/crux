// custom-plugin/custom-tools.ts
// Main plugin entry point - imports and combines all tools and hooks

import type { Plugin } from '@opencode-ai/plugin';
import { imageMessageHook } from './image-tools.js';
import { skillsTools } from './skills-tools.js';
import { skillManageTools } from './skill-manage-tools.js';
import { connectorTools } from './connector-tools.js';
import { markdownMemoryTools } from './markdown-memory-tools.js';
import { generativeUiTools } from './generative-ui-tools.js';
import { webSearchImagesTools } from './web-search-images.js';
import { imageGenTools } from './image-gen-tools.js';
import { mediaAnalysisTools } from './media-analysis-tools.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CUSTOM_TOOLS');

export const CustomToolsPlugin: Plugin = async () => {
  const hasGeminiKey = !!process.env.GEMINI_API_KEY;
  const hasOpenAIKey = !!process.env.OPENAI_API_KEY;
  const hasOpenRouterKey = !!process.env.OPENROUTER_API_KEY;
  const hasTavilyKey = !!process.env.TAVILY_API_KEY;
  const hasMediaAnalysis = hasGeminiKey || hasOpenRouterKey;
  const hasImageGen = hasGeminiKey || hasOpenAIKey || hasOpenRouterKey;
  log.info(`Image vision: enabled (auto-injects via chat.message hook) | Image gen: ${hasImageGen ? 'enabled' : 'key-pending (registered; self-guards at call time)'} | Web search: ${hasTavilyKey ? 'enabled' : 'key-pending (registered; self-guards at call time)'} | Media analysis: ${hasMediaAnalysis ? 'enabled' : 'key-pending (registered; self-guards at call time)'}`);

  return {
    tool: {
      ...skillsTools,
      ...skillManageTools,
      ...connectorTools,
      ...markdownMemoryTools,
      ...generativeUiTools,
      // Always register — never gate on a key at load time. The plugin reads
      // env ONCE at subprocess spawn, so a key added mid-session (or a key
      // store repointed by a data-dir move) would otherwise drop the tool from
      // the model's tool list, surfacing as a confusing "invalid tool
      // 'generate_image'" instead of a usable tool. Each tool self-guards on
      // its API key inside execute() and returns an actionable "add a key"
      // message when absent, so always-on is strictly safer than gating.
      ...webSearchImagesTools,
      ...imageGenTools,
      ...mediaAnalysisTools,
    },

    'chat.message': imageMessageHook,
  };
};

export default CustomToolsPlugin;
