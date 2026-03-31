// opencode-plugin/custom-tools.ts
// Main plugin entry point - imports and combines all tools and hooks

import type { Plugin } from '@opencode-ai/plugin';
import { imageMessageHook } from './image-tools.js';
import { skillsTools } from './skills-tools.js';
import { sessionHistoryTools } from './session-history-tools.js';
import { personalizationTools } from './personalization-tools.js';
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
  const hasMediaAnalysis = hasGeminiKey || hasOpenRouterKey;
  const hasImageGen = hasGeminiKey || hasOpenAIKey || hasOpenRouterKey;
  log.info(`Image vision: enabled (auto-injects via chat.message hook) | Image gen: ${hasImageGen ? 'enabled' : 'disabled (no GEMINI/OPENAI/OPENROUTER key)'} | Media analysis: ${hasMediaAnalysis ? 'enabled' : 'disabled (no GEMINI/OPENROUTER key)'}`);

  return {
    tool: {
      // Skills management tools (find_skills, use_skill)
      ...skillsTools,
      // Session history recall (reads daily summary files)
      ...sessionHistoryTools,
      // User personalization profile (consolidated behavioral guide)
      ...personalizationTools,
      // Generative UI tools (render_visualization)
      ...generativeUiTools,
      // Rich web search with images (web_search_images)
      ...webSearchImagesTools,
      // Image generation via Gemini or OpenRouter (available when either key is configured)
      ...(hasImageGen ? imageGenTools : {}),
      // Video/audio analysis via Gemini or OpenRouter (available when either key is configured)
      ...(hasMediaAnalysis ? mediaAnalysisTools : {}),
    },

    // Auto-detect image file paths/URLs in user messages and inject them
    // as file parts so the agent sees them through its selected model's vision.
    'chat.message': imageMessageHook,
  };
};

export default CustomToolsPlugin;
