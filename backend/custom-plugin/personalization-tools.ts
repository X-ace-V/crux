// custom-plugin/personalization-tools.ts
// Single tool that returns both workstyle and personal-contents profiles in one
// call, saving a tool slot (~80 tokens) and a round-trip on every session.

import fs from 'fs';
import path from 'path';
import { assertReadAllowed } from './path-guard.js';
import { getCruxDir, extractErrorMessage } from './shared.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('PERSONALIZATION');

const CRUX_DIR = getCruxDir();
const PROFILES_DIR = path.join(CRUX_DIR, 'profiles');
const WORKSTYLE_PATH = path.join(PROFILES_DIR, 'workstyle.md');
const PERSONAL_CONTENTS_PATH = path.join(PROFILES_DIR, 'personal-contents.md');
const LEGACY_PROFILE_PATH = path.join(CRUX_DIR, 'personalized.md');

const readProfileFile = (filePath: string, guardDir: string): string | null => {
  if (!fs.existsSync(filePath)) return null;
  assertReadAllowed(filePath, guardDir);
  const content = fs.readFileSync(filePath, 'utf-8').trim();
  return content || null;
};

export const personalizationTools = {
  get_user_profile: {
    description: `Retrieve the user's full personalization profile — workstyle (communication style, response preferences, interaction patterns) and personal interests (domain expertise, hobbies, routine). Use this at the start of a conversation to adapt your tone and approach to the user.`,
    args: {},
    async execute() {
      try {
        const sections: string[] = [];

        const workstyle = readProfileFile(WORKSTYLE_PATH, PROFILES_DIR)
          ?? readProfileFile(LEGACY_PROFILE_PATH, CRUX_DIR);
        if (workstyle) {
          sections.push(workstyle);
        }

        const personal = readProfileFile(PERSONAL_CONTENTS_PATH, PROFILES_DIR);
        if (personal) {
          sections.push(personal);
        }

        if (sections.length === 0) {
          return 'No user profile available yet. It will be generated after enough session data is collected.';
        }

        return sections.join('\n\n---\n\n');
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('Error:', message);
        return `Failed to retrieve user profile: ${message}`;
      }
    },
  },
};
