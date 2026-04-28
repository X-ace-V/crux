// custom-plugin/browser-skills-tools.ts
// Browser-specific skills tools — exposes the extension-only skills to the
// browser extension agent. The same skill names are filtered OUT for the
// desktop agent in services/skills/skills.ts and custom-plugin/skills-tools.ts
// (single source of truth: services/skills/extensionSkills.ts).

import { z } from 'zod';
import { loadSkill } from '../services/skills/skills.js';
import { EXTENSION_ONLY_SKILLS } from '../services/skills/extensionSkills.js';
import { extractErrorMessage } from './shared.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('BROWSER_SKILLS');

const BROWSER_SKILL_NAMES = Array.from(EXTENSION_ONLY_SKILLS);

export const browserSkillsTools = {
  find_skills: {
    description: `List all available browser automation skills with their names and descriptions.
Use this tool when you need to see what specialized skills are available for browser tasks.
After finding a skill, use the use_skill tool to load its full instructions.`,
    args: {},
    async execute() {
      try {
        const skills = BROWSER_SKILL_NAMES
          .map((name) => loadSkill(name))
          .filter((skill): skill is NonNullable<typeof skill> => skill !== null);

        if (skills.length === 0) {
          return 'No browser skills available.';
        }

        const skillsList = skills
          .map((skill, i) => `${i + 1}. ${skill.name}\n   ${skill.description}`)
          .join('\n\n');

        return `Available Browser Skills (${skills.length}):\n\n${skillsList}\n\nUse the use_skill tool with a skill name to load its full instructions.`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('Error:', message);
        return `Failed to load skills: ${message}`;
      }
    },
  },

  use_skill: {
    description: `Load the full instructions and content for a specific browser skill.
Call this tool when you need detailed guidance for a task that matches a skill's purpose.
First use find_skills to see available skills, then use this tool with the skill name.`,
    args: {
      skill_name: z.string().describe('The exact name of the skill to load (from find_skills)'),
    },
    async execute(args: { skill_name: string }) {
      const { skill_name } = args;

      if (!skill_name || skill_name.trim() === '') {
        return 'Error: skill_name is required. Use find_skills to see available skills.';
      }

      if (!EXTENSION_ONLY_SKILLS.has(skill_name)) {
        return `Skill "${skill_name}" is not available for browser automation.\n\nUse find_skills to see available browser skills.`;
      }

      try {
        const skill = loadSkill(skill_name);

        if (!skill) {
          return `Skill not found: "${skill_name}"\n\nUse find_skills to see available skills.`;
        }

        return `# Skill: ${skill.name}\n\n${skill.content}\n\n---\nYou have now loaded the "${skill.name}" skill. Follow the instructions above to complete the task.`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('Error:', message);
        return `Failed to load skill "${skill_name}": ${message}`;
      }
    },
  },
};
