// opencode-plugin/personalization-tools.ts
// Agent tools for retrieving split user personalization profiles.

import fs from 'fs';
import path from 'path';
import os from 'os';
import { assertReadAllowed } from './path-guard.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('PERSONALIZATION');

/**
 * Resolve platform-specific Crux data directory (mirrors config.ts logic)
 */
const getCruxDir = (): string => {
  const platform = os.platform();
  switch (platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localAppData, 'Crux');
    }
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
    default:
      return path.join(os.homedir(), '.local', 'share', 'crux');
  }
};

const CRUX_DIR = getCruxDir();
const PROFILES_DIR = path.join(CRUX_DIR, 'profiles');
const WORKSTYLE_PATH = path.join(PROFILES_DIR, 'workstyle.md');
const PERSONAL_CONTENTS_PATH = path.join(PROFILES_DIR, 'personal-contents.md');
const LEGACY_PROFILE_PATH = path.join(CRUX_DIR, 'personalized.md');

export const personalizationTools = {
  get_workstyle_profile: {
    description: `Retrieve the user's workstyle profile — a consolidated guide built from observed interaction patterns across all past sessions. Use this tool to adapt your response style, tone, detail level, and communication approach. The profile includes communication style, response preferences, interaction patterns, and key guidelines. Falls back to legacy profile if the new one isn't available yet.`,
    args: {},
    async execute() {
      try {
        // Try new workstyle profile first
        if (fs.existsSync(WORKSTYLE_PATH)) {
          assertReadAllowed(WORKSTYLE_PATH, PROFILES_DIR);
          const content = fs.readFileSync(WORKSTYLE_PATH, 'utf-8').trim();
          if (content) return content;
        }

        // Fallback to legacy personalized.md
        if (fs.existsSync(LEGACY_PROFILE_PATH)) {
          assertReadAllowed(LEGACY_PROFILE_PATH, CRUX_DIR);
          const content = fs.readFileSync(LEGACY_PROFILE_PATH, 'utf-8').trim();
          if (content) return content;
        }

        return 'No workstyle profile available yet. It will be generated after enough session data is collected.';
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        log.error('Error:', message);
        return `Failed to retrieve workstyle profile: ${message}`;
      }
    },
  },

  get_personal_profile: {
    description: `Retrieve the user's personal-contents profile — stable personal attributes like domain interests, hobbies, and routine preferences observed across sessions. Use this tool when you need context about the user's interests or domain expertise to personalize responses.`,
    args: {},
    async execute() {
      try {
        if (fs.existsSync(PERSONAL_CONTENTS_PATH)) {
          assertReadAllowed(PERSONAL_CONTENTS_PATH, PROFILES_DIR);
          const content = fs.readFileSync(PERSONAL_CONTENTS_PATH, 'utf-8').trim();
          if (content) return content;
        }

        return 'No personal-contents profile available yet. It will be generated after enough session data is collected.';
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        log.error('Error:', message);
        return `Failed to retrieve personal-contents profile: ${message}`;
      }
    },
  },
};
