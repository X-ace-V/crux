// custom-plugin/browser-tools.ts
// Lightweight plugin for the browser extension agent
// Only includes web_search_images (no file-based tools like skills, session history, etc.)

import type { Plugin } from '@opencode-ai/plugin';
import { webSearchImagesTools } from './web-search-images.js';

export const BrowserToolsPlugin: Plugin = async () => {
  return {
    tool: {
      ...webSearchImagesTools,
    },
  };
};

export default BrowserToolsPlugin;
