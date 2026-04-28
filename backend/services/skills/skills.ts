// services/skills/skills.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadCustomSkillsRegistry } from './customSkills.js';
import { isExtensionOnlySkill } from './extensionSkills.js';
import { getUserPaths } from '../../config.js';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT } from '../../config/env.js';

const log = createLogger('SKILLS');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SKILL_MARKDOWN_FILE = 'SKILL.md';
const BUNDLED_SKILLS_DIRECTORY = path.join(PROJECT_ROOT, 'skills');

import type { Skill } from '../../types/skills.js';

export type { Skill };

interface ParsedSkillFrontmatter {
  name: string;
  description: string;
  body: string;
}

// ── Helpers ──

const toPortablePath = (filePath: string): string => filePath.replaceAll('\\', '/');

const parseFrontmatter = (content: string): ParsedSkillFrontmatter => {
  const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);

  if (!frontmatterMatch) {
    return { name: '', description: '', body: content };
  }

  const frontmatterBlock = frontmatterMatch[1];
  const skillBody = frontmatterMatch[2];

  const nameMatch = frontmatterBlock.match(/^name:\s*(.+)$/m);
  const descriptionMatch = frontmatterBlock.match(/^description:\s*(.+)$/m);

  return {
    name: nameMatch?.[1]?.trim() || '',
    description: descriptionMatch?.[1]?.trim() || '',
    body: skillBody.trim(),
  };
};

const readSkillFromDirectory = (
  skillDirectory: string,
  fallbackName: string,
  isCustom = false,
): Skill | null => {
  const skillMarkdownPath = path.join(skillDirectory, SKILL_MARKDOWN_FILE);

  if (!fs.existsSync(skillMarkdownPath)) {
    return null;
  }

  try {
    const skillMarkdownContent = fs.readFileSync(skillMarkdownPath, 'utf-8');
    const { name, description, body } = parseFrontmatter(skillMarkdownContent);
    const resolvedBody = body.replaceAll('{{SKILL_DIR}}', toPortablePath(skillDirectory));

    return {
      name: name || fallbackName,
      description,
      content: resolvedBody,
      ...(isCustom ? { isCustom: true } : {}),
    };
  } catch (error) {
    log.error(`Failed to load ${isCustom ? 'custom' : 'built-in'} ${fallbackName}:`, error);
    return null;
  }
};

const resolveBundledSkillDirectory = (skillName: string): string | null => {
  const bundledSkillDirectory = path.join(BUNDLED_SKILLS_DIRECTORY, skillName);
  const bundledSkillPath = path.join(bundledSkillDirectory, SKILL_MARKDOWN_FILE);

  if (!fs.existsSync(bundledSkillPath)) {
    return null;
  }

  return bundledSkillDirectory;
};

// ── Public API ──

export const loadSkill = (skillName: string): Skill | null => {
  const bundledSkillDirectory = resolveBundledSkillDirectory(skillName);

  if (!bundledSkillDirectory) {
    log.warn(`Skill not found: ${skillName}`);
    return null;
  }

  return readSkillFromDirectory(bundledSkillDirectory, skillName);
};

// Skills are read-only templates shipped with the backend — they don't need a
// per-session copy inside the user's project. The agent invokes scripts via the
// absolute bundled path, which stays out of the user's file tree entirely.
export const loadSkillForSession = (skillName: string, _sessionCwd: string): Skill | null => {
  const sourceSkillDirectory = resolveBundledSkillDirectory(skillName);

  if (!sourceSkillDirectory) {
    log.warn(`Skill not found: ${skillName}`);
    return null;
  }

  try {
    const skillMarkdownPath = path.join(sourceSkillDirectory, SKILL_MARKDOWN_FILE);
    const skillMarkdownContent = fs.readFileSync(skillMarkdownPath, 'utf-8');
    const { name, description, body } = parseFrontmatter(skillMarkdownContent);

    return {
      name: name || skillName,
      description,
      content: body.replaceAll('{{SKILL_DIR}}', toPortablePath(sourceSkillDirectory)),
    };
  } catch (error) {
    log.error(`Failed to load skill for session ${skillName}:`, error);
    return null;
  }
};

/**
 * Loads all bundled skills + the user's custom skills.
 *
 * @param username — owner of the custom-skills registry to merge in
 * @param options.includeExtensionOnly — defaults to false. When false (the
 *        desktop / Settings UI / desktop agent path), skills meant only for
 *        the browser extension agent are filtered out. The extension's own
 *        tooling sets this true when it needs the full list.
 */
export const loadAllSkills = (
  username?: string,
  options: { includeExtensionOnly?: boolean } = {},
): Skill[] => {
  const { includeExtensionOnly = false } = options;
  const allSkills: Skill[] = [];

  if (fs.existsSync(BUNDLED_SKILLS_DIRECTORY)) {
    const bundledSkillNames = fs.readdirSync(BUNDLED_SKILLS_DIRECTORY);

    for (const bundledSkillName of bundledSkillNames) {
      // Skip extension-only skills for desktop callers. The directory name
      // matches the skill name in every existing bundle so this gate is
      // safe to apply before reading SKILL.md.
      if (!includeExtensionOnly && isExtensionOnlySkill(bundledSkillName)) {
        continue;
      }

      const bundledSkillDirectory = path.join(BUNDLED_SKILLS_DIRECTORY, bundledSkillName);
      const bundledSkill = readSkillFromDirectory(bundledSkillDirectory, bundledSkillName);

      if (bundledSkill) {
        allSkills.push(bundledSkill);
      }
    }
  }

  if (!username) {
    return allSkills;
  }

  const customSkillRegistry = loadCustomSkillsRegistry(username);
  const { skillsStorePath } = getUserPaths(username);

  for (const [customSkillId, customSkillConfig] of Object.entries(customSkillRegistry)) {
    const customSkillDirectory = path.join(skillsStorePath, customSkillId);
    const customSkill = readSkillFromDirectory(customSkillDirectory, customSkillConfig.name, true);

    if (!customSkill) {
      continue;
    }

    allSkills.push({
      ...customSkill,
      name: customSkill.name || customSkillConfig.name,
      description: customSkill.description || customSkillConfig.description,
      isCustom: true,
    });
  }

  log.info(`Loaded ${allSkills.length} skills (${Object.keys(customSkillRegistry).length} custom)`);
  return allSkills;
};
