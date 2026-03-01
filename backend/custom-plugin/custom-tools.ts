// opencode-plugin/openwork-tools.ts
// Main plugin entry point - imports and combines all tools

import type { Plugin } from '@opencode-ai/plugin';
import { imageTools, getAvailableProviderNames } from './image-tools.js';
import { skillsTools } from './skills-tools.js';

export const CustomToolsPlugin: Plugin = async () => {
  // Log tool availability
  const availableProviders = getAvailableProviderNames();
  if (availableProviders.length > 0) {
    console.log(`[Custom PLUGIN] analyze_image enabled (providers: ${availableProviders.join(', ')})`);
  } else {
    console.warn('[Custom PLUGIN] No vision API key set - analyze_image tool will prompt user to add one');
  }

  return {
    tool: {
      // Image analysis tool (uses any available vision provider)
      ...imageTools,

      // Skills management tools (find_skills, use_skill)
      ...skillsTools,
    },
  };
};

export default CustomToolsPlugin;
