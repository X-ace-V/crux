// custom-plugin/skills-tools.ts
// Skills management tools for the OpenCode agent

import { z } from 'zod';
import { loadAllSkills, loadSkill, loadSkillForSession } from '../services/skills/skills.js';
import type { ToolContext } from '@opencode-ai/plugin/tool';
import { loadCustomSkillsRegistry } from '../services/skills/customSkills.js';
import { isExtensionOnlySkill } from '../services/skills/extensionSkills.js';
import { browserSkillsEnabledForCurrentProcess } from '../services/mcp/browserSkillGate.js';
import { extractErrorMessage } from './shared.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SKILLS_TOOLS');

export const skillsTools = {
  find_skills: {
    description: `List all available skills with their names and descriptions.
Use this tool when you need to see what specialized skills are available.
After finding a skill, use the use_skill tool to load its full instructions.`,
    args: {},
    async execute() {
      try {
        // CRUX_USERNAME is set in the OpenCode plugin process, so the agent's
        // skill list includes the user's custom + agent-authored skills, read
        // fresh from disk every call (a skill created this turn shows up now).
        const username = process.env.CRUX_USERNAME;
        const skills = loadAllSkills(username, {
          includeExtensionOnly: browserSkillsEnabledForCurrentProcess(),
        });

        if (skills.length === 0) {
          return 'No skills available.';
        }

        const registry = loadCustomSkillsRegistry(username);
        const customScopeMap = new Map<string, string>();
        for (const config of Object.values(registry)) {
          const tag = config.scope === 'global' ? '[Custom · Global]' : '[Custom · Project]';
          customScopeMap.set(config.name, tag);
        }

        const skillsList = skills
          .map((skill, i) => {
            const tag = skill.isCustom ? ` ${customScopeMap.get(skill.name) || '[Custom]'}` : '';
            return `${i + 1}. ${skill.name}${tag}\n   ${skill.description}`;
          })
          .join('\n\n');

        return `Available Skills (${skills.length}):\n\n${skillsList}\n\nUse the use_skill tool with a skill name to load its full instructions.`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('Error:', message);
        return `Failed to load skills: ${message}`;
      }
    },
  },

  use_skill: {
    description: `Load the full instructions and content for a specific skill.
Call this tool when you need detailed guidance for a task that matches a skill's purpose.
First use find_skills to see available skills, then use this tool with the skill name.`,
    args: {
      skill_name: z.string().describe('The exact name of the skill to load (from find_skills)'),
    },
    async execute(args: { skill_name: string }, ctx: ToolContext) {
      const { skill_name } = args;

      if (!skill_name || skill_name.trim() === '') {
        return 'Error: skill_name is required. Use find_skills to see available skills.';
      }

      // Browser skills require the selected Chrome MCP for this
      // OpenCode process. The backend flips a small file-backed gate only
      // when the user selects chrome-browser for the active chat.
      if (isExtensionOnlySkill(skill_name) && !browserSkillsEnabledForCurrentProcess()) {
        return `Skill "${skill_name}" requires Chrome to be connected for this chat. Select Chrome, then use find_skills again.`;
      }

      try {
        // ctx.directory is undefined in sandbox sessions without a working directory
        const skill = ctx.directory
          ? loadSkillForSession(skill_name, ctx.directory)
          : loadSkill(skill_name);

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
