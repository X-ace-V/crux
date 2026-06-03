// custom-plugin/skill-manage-tools.ts
// Self-improvement: lets the agent AUTHOR its own skills (Hermes-style
// skill_manage). It thin-wraps services/skills/customSkills.ts so there is one
// source of truth for storage + validation. Everything is written to the user's
// skill store, which find_skills/use_skill read fresh from disk — so a skill
// created in a chat is usable from that same moment, no session restart.

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { ToolContext } from '@opencode-ai/plugin/tool';
import { getUserPaths } from '../config.js';
import {
  addCustomSkill,
  updateSkillContent,
  removeCustomSkill,
  removeSkillFromProjects,
  loadCustomSkillsRegistry,
  validateSkillMd,
  deploySkillsToProject,
} from '../services/skills/customSkills.js';
import { extractErrorMessage } from './shared.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SKILL_MANAGE');

const SKILL_MARKDOWN_FILE = 'SKILL.md';

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Resolve a stored skill's id (registry key) from a human name the agent passes.
const resolveSkillId = (username: string, name: string): string | null => {
  const registry = loadCustomSkillsRegistry(username);
  const needle = name.toLowerCase();
  const slug = slugify(name);
  const entry = Object.entries(registry).find(
    ([id, config]) => id === name || id === slug || config.name.toLowerCase() === needle,
  );
  return entry ? entry[0] : null;
};

const readStoredSkillMd = (username: string, id: string): string => {
  const { skillsStorePath } = getUserPaths(username);
  return fs.readFileSync(path.join(skillsStorePath, id, SKILL_MARKDOWN_FILE), 'utf-8');
};

// Best-effort: also deploy into the connected project's .opencode/skills/ so the
// skill is available via OpenCode's native loader in FUTURE sessions too. The
// in-session usability does NOT depend on this — it comes from use_skill reading
// the store directly. Failure here is non-fatal.
const tryDeployToProject = async (username: string, directory?: string): Promise<void> => {
  if (!directory) return;
  try {
    await deploySkillsToProject(directory, username);
  } catch (error) {
    log.warn('Best-effort skill deploy to project failed:', extractErrorMessage(error));
  }
};

export const skillManageTools = {
  skill_manage: {
    description: `Author and maintain your OWN reusable skills (self-improvement). A skill is a SKILL.md the agent loads later via use_skill to avoid re-deriving a workflow.

WHEN TO USE (capture, don't re-derive):
- You just finished a non-trivial task (~5+ tool calls) and would repeat the steps next time.
- You discovered a non-obvious workaround, fix, or sequence.
- The user corrected your approach and the corrected procedure is worth keeping.

A newly created or edited skill is usable IMMEDIATELY in this same chat — call find_skills then use_skill right after.

ACTIONS:
- create: new skill. Provide name + content (full SKILL.md).
- patch: small targeted edit. Provide name + old_string (a unique substring) + new_string. PREFERRED for updates — token-efficient.
- edit: large rewrite. Provide name + content (full replacement SKILL.md).
- delete: remove a skill. Provide name.

SKILL.md FORMAT (required):
---
name: kebab-case-name
description: One line describing when to use this skill.
---
## When to Use
## Procedure
## Pitfalls
## Verification

This tool only manages YOUR custom skills; it never touches built-in skills.`,
    args: {
      action: z.enum(['create', 'patch', 'edit', 'delete']).describe('create, patch, edit, or delete.'),
      name: z.string().describe('Skill name (kebab-case for create; the existing name for patch/edit/delete).'),
      content: z.string().optional().describe('Full SKILL.md content for create and edit.'),
      old_string: z.string().optional().describe('For patch: a unique substring of the current SKILL.md to replace.'),
      new_string: z.string().optional().describe('For patch: the replacement text for old_string.'),
    },
    async execute(
      args: { action: 'create' | 'patch' | 'edit' | 'delete'; name: string; content?: string; old_string?: string; new_string?: string },
      ctx: ToolContext,
    ) {
      const username = process.env.CRUX_USERNAME;
      if (!username) return 'Skill management unavailable: CRUX_USERNAME is not set.';

      const name = args.name?.trim();
      if (!name) return 'Error: name is required.';

      try {
        if (args.action === 'create') {
          const content = args.content?.trim();
          if (!content) return 'Error: content (full SKILL.md) is required for create.';

          const validation = validateSkillMd(content);
          if (!validation.valid) return `Invalid SKILL.md: ${validation.error}`;

          if (resolveSkillId(username, name)) {
            return `A skill named "${name}" already exists. Use action "patch" or "edit" to change it.`;
          }

          const config = addCustomSkill({
            name,
            scope: 'global',
            files: { [SKILL_MARKDOWN_FILE]: Buffer.from(content, 'utf-8') },
            userId: username,
          });
          await tryDeployToProject(username, ctx.directory);
          log.info(`Agent created skill: ${config.id}`);
          return `Created skill "${config.name}". It is usable right now — call use_skill "${config.name}" to load it.`;
        }

        const id = resolveSkillId(username, name);
        if (!id) return `Skill "${name}" not found. Use find_skills to see existing skills, or action "create" to make it.`;

        if (args.action === 'delete') {
          removeSkillFromProjects(id, username);
          removeCustomSkill(id, username);
          log.info(`Agent deleted skill: ${id}`);
          return `Deleted skill "${name}".`;
        }

        if (args.action === 'patch') {
          const oldString = args.old_string ?? '';
          if (!oldString) return 'Error: old_string is required for patch.';
          if (args.new_string === undefined) return 'Error: new_string is required for patch.';

          const current = readStoredSkillMd(username, id);
          const occurrences = current.split(oldString).length - 1;
          if (occurrences === 0) return `patch failed: old_string not found in "${name}"'s SKILL.md.`;
          if (occurrences > 1) return `patch failed: old_string appears ${occurrences} times in "${name}". Use a longer, unique substring.`;

          const next = current.replace(oldString, args.new_string);
          const validation = validateSkillMd(next);
          if (!validation.valid) return `patch would make SKILL.md invalid: ${validation.error}`;

          updateSkillContent(id, next, username);
          await tryDeployToProject(username, ctx.directory);
          log.info(`Agent patched skill: ${id}`);
          return `Patched skill "${name}". The update is live now via use_skill "${name}".`;
        }

        // edit — full replacement
        const content = args.content?.trim();
        if (!content) return 'Error: content (full SKILL.md) is required for edit.';

        const validation = validateSkillMd(content);
        if (!validation.valid) return `Invalid SKILL.md: ${validation.error}`;

        updateSkillContent(id, content, username);
        await tryDeployToProject(username, ctx.directory);
        log.info(`Agent edited skill: ${id}`);
        return `Updated skill "${name}". The new version is live now via use_skill "${name}".`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('skill_manage error:', message);
        return `skill_manage ${args.action} failed: ${message}`;
      }
    },
  },
};
