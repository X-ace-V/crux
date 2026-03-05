// opencode-plugin/personalization-tools.ts
// Agent tool for retrieving the consolidated user personalization profile.

import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * Resolve the personalized.md path (same logic as config.ts)
 */
const getPersonalizedProfilePath = (): string => {
  const platform = os.platform();
  let cruxDir: string;
  switch (platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      cruxDir = path.join(localAppData, 'Crux');
      break;
    }
    case 'darwin':
      cruxDir = path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
      break;
    default:
      cruxDir = path.join(os.homedir(), '.local', 'share', 'crux');
      break;
  }
  return path.join(cruxDir, 'personalized.md');
};

const PROFILE_PATH = getPersonalizedProfilePath();

export const personalizationTools = {
  get_user_personalization: {
    description: `Retrieve the user's personalization profile — a consolidated behavioral guide built from observed interaction patterns across all past sessions. Use this tool when you want to adapt your response style, tone, or detail level to match the user's preferences. The profile includes communication style, response preferences, domain interests, interaction patterns, and key guidelines.`,
    args: {},
    async execute() {
      try {
        if (!fs.existsSync(PROFILE_PATH)) {
          return 'No personalization profile available yet. It will be generated after enough session data is collected.';
        }

        const content = fs.readFileSync(PROFILE_PATH, 'utf-8').trim();
        if (!content) {
          return 'No personalization profile available yet. It will be generated after enough session data is collected.';
        }

        return content;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        console.error('[GET_USER_PERSONALIZATION] Error:', message);
        return `Failed to retrieve personalization profile: ${message}`;
      }
    },
  },
};
