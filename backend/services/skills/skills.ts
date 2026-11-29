// services/skills/skills.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadCustomSkillsRegistry } from './customSkills.js';
import { isExtensionOnlySkill } from './extensionSkills.js';
import { getUserPaths } from '../../config.js';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT } from '../../config/projectRoot.js';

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
  // Guard against path traversal: `skillName` reaches here from
  // GET /api/skills/:name/content, so reject separators / `..` and confirm the
  // resolved path stays inside BUNDLED_SKILLS_DIRECTORY before touching disk.
  if (!skillName || skillName.includes('/') || skillName.includes('\\') || skillName.includes('\0')) {
    return null;
  }

  const bundledSkillDirectory = path.resolve(BUNDLED_SKILLS_DIRECTORY, skillName);
  const skillsRoot = path.resolve(BUNDLED_SKILLS_DIRECTORY);
  if (bundledSkillDirectory !== path.join(skillsRoot, skillName) ||
      !(bundledSkillDirectory + path.sep).startsWith(skillsRoot + path.sep)) {
    return null;
  }

  const bundledSkillPath = path.join(bundledSkillDirectory, SKILL_MARKDOWN_FILE);

  if (!fs.existsSync(bundledSkillPath)) {
    return null;
  }

  return bundledSkillDirectory;
};

const slugifySkillName = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Resolve a CUSTOM skill (one the user uploaded or the agent authored via
// skill_manage) directly from the user's on-disk store. This always reads the
// registry + SKILL.md fresh — no caching — which is exactly what lets a skill
// created mid-chat be loaded by use_skill on the very next tool call, without
// waiting for OpenCode to re-read .opencode/skills/ on its next startup.
const resolveCustomSkillDirectory = (skillName: string, username: string): string | null => {
  const registry = loadCustomSkillsRegistry(username);
  const { skillsStorePath } = getUserPaths(username);

  const needle = skillName.toLowerCase();
  const slug = slugifySkillName(skillName);
  const match = Object.entries(registry).find(
    ([id, config]) => id === skillName || id === slug || config.name.toLowerCase() === needle,
  );
  if (!match) return null;

  const customSkillDirectory = path.join(skillsStorePath, match[0]);
  return fs.existsSync(path.join(customSkillDirectory, SKILL_MARKDOWN_FILE))
    ? customSkillDirectory
    : null;
};

// ── Public API ──

// `username` defaults to CRUX_USERNAME, which is only set inside the spawned
// OpenCode plugin process. So custom-skill fallback activates for the agent's
// find_skills/use_skill path, while main-backend route callers (no env) keep
// their original bundled-only behavior unchanged.
export const loadSkill = (
  skillName: string,
  username: string | undefined = process.env.CRUX_USERNAME,
): Skill | null => {
  const bundledSkillDirectory = resolveBundledSkillDirectory(skillName);
  if (bundledSkillDirectory) {
    return readSkillFromDirectory(bundledSkillDirectory, skillName);
  }

  if (username) {
    const customSkillDirectory = resolveCustomSkillDirectory(skillName, username);
    if (customSkillDirectory) {
      return readSkillFromDirectory(customSkillDirectory, skillName, true);
    }
  }

  log.warn(`Skill not found: ${skillName}`);
  return null;
};

// Skills are read-only templates shipped with the backend — they don't need a
// per-session copy inside the user's project. The agent invokes scripts via the
// absolute bundled path, which stays out of the user's file tree entirely.
// Custom skills resolve from the user's store (read fresh), so a freshly
// authored skill is immediately loadable in the same session.
export const loadSkillForSession = (
  skillName: string,
  _sessionCwd: string,
  username: string | undefined = process.env.CRUX_USERNAME,
): Skill | null => {
  const bundledSkillDirectory = resolveBundledSkillDirectory(skillName);
  const sourceSkillDirectory = bundledSkillDirectory
    ?? (username ? resolveCustomSkillDirectory(skillName, username) : null);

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
