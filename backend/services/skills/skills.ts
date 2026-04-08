// services/skills/skills.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadCustomSkillsRegistry } from './customSkills.js';
import { getUserPaths } from '../../config.js';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT } from '../../config/env.js';

const log = createLogger('SKILLS');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SKILL_MARKDOWN_FILE = 'SKILL.md';
const SESSION_SKILLS_DIRECTORY = '.crux-skills';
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

const copySkillAssets = (sourceDirectory: string, destinationDirectory: string): void => {
  if (!fs.existsSync(sourceDirectory)) return;

  const directoryEntries = fs.readdirSync(sourceDirectory, { withFileTypes: true });

  for (const directoryEntry of directoryEntries) {
    if (directoryEntry.name.toUpperCase() === SKILL_MARKDOWN_FILE) {
      continue;
    }

    const sourcePath = path.join(sourceDirectory, directoryEntry.name);
    const destinationPath = path.join(destinationDirectory, directoryEntry.name);

    if (directoryEntry.isDirectory()) {
      fs.mkdirSync(destinationPath, { recursive: true });
      copySkillAssets(sourcePath, destinationPath);
      continue;
    }

    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
    fs.copyFileSync(sourcePath, destinationPath);
  }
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

export const loadSkillForSession = (skillName: string, sessionCwd: string): Skill | null => {
  const sourceSkillDirectory = resolveBundledSkillDirectory(skillName);

  if (!sourceSkillDirectory) {
    log.warn(`Skill not found: ${skillName}`);
    return null;
  }

  try {
    const skillMarkdownPath = path.join(sourceSkillDirectory, SKILL_MARKDOWN_FILE);
    const skillMarkdownContent = fs.readFileSync(skillMarkdownPath, 'utf-8');
    const { name, description, body } = parseFrontmatter(skillMarkdownContent);

    const sessionSkillDirectory = path.join(sessionCwd, SESSION_SKILLS_DIRECTORY, skillName);
    copySkillAssets(sourceSkillDirectory, sessionSkillDirectory);

    return {
      name: name || skillName,
      description,
      content: body.replaceAll('{{SKILL_DIR}}', `./${SESSION_SKILLS_DIRECTORY}/${skillName}`),
    };
  } catch (error) {
    log.error(`Failed to load skill for session ${skillName}:`, error);
    return null;
  }
};

export const loadAllSkills = (username?: string): Skill[] => {
  const allSkills: Skill[] = [];

  if (fs.existsSync(BUNDLED_SKILLS_DIRECTORY)) {
    const bundledSkillNames = fs.readdirSync(BUNDLED_SKILLS_DIRECTORY);

    for (const bundledSkillName of bundledSkillNames) {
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
