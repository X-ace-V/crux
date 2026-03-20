// opencode-plugin/custom-tools.ts
// Main plugin entry point - imports and combines all tools and hooks

import type { Plugin } from '@opencode-ai/plugin';
import { imageMessageHook } from './image-tools.js';
import { skillsTools } from './skills-tools.js';
import { sessionHistoryTools } from './session-history-tools.js';
import { personalizationTools } from './personalization-tools.js';
import { generativeUiTools } from './generative-ui-tools.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CUSTOM_TOOLS');

export const CustomToolsPlugin: Plugin = async () => {
  log.info('Image vision: enabled (auto-injects via chat.message hook)');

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
    },

    // Auto-detect image file paths/URLs in user messages and inject them
    // as file parts so the agent sees them through its selected model's vision.
    'chat.message': imageMessageHook,
  };
};

export default CustomToolsPlugin;
