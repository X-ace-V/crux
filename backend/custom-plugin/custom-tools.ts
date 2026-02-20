// opencode-plugin/openwork-tools.ts
// Main plugin entry point - imports and combines all tools

import type { Plugin } from '@opencode-ai/plugin';
import { browserTools } from './browser-tools.js';
import { imageTools } from './image-tools.js';
import { skillsTools } from './skills-tools.js';

export const CustomToolsPlugin: Plugin = async () => {
  // Log tool availability
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    console.warn('[Custom PLUGIN] GEMINI_API_KEY not set - analyze_image tool disabled');
  }

  return {
    tool: {
      // Browser automation tools (tab management, navigation, interaction, etc.)
      ...browserTools,

      // Image analysis tool (requires GEMINI_API_KEY)
      ...imageTools,

      // Skills management tools (find_skills, use_skill)
      ...skillsTools,
    },
  };
};

export default CustomToolsPlugin;
