// custom-plugin/browser-tools.ts
// Plugin for the browser extension agent
// Includes web_search_images + browser-specific skills (excalidraw, content-to-diagram, modify-web)
// Plus recall_about_user for personalization (user identity + workstyle + preferences)

import type { Plugin } from '@opencode-ai/plugin';
import { webSearchImagesTools } from './web-search-images.js';
import { browserSkillsTools } from './browser-skills-tools.js';
import { recallTool } from './recall-tool.js';

export const BrowserToolsPlugin: Plugin = async () => {
  return {
    tool: {
      ...webSearchImagesTools,
      ...browserSkillsTools,
      ...recallTool,
    },
  };
};

export default BrowserToolsPlugin;
