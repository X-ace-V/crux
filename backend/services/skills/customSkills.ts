// services/skills/customSkills.ts

import fs from 'fs';
import path from 'path';
import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SKILLS');

const SKILL_MARKDOWN_FILE = 'SKILL.md';
const PROJECT_SKILLS_DIRECTORY = path.join('.opencode', 'skills');

interface SkillStoragePaths {
  registryPath: string;
  storePath: string;
}

interface SkillValidationResult {
  valid: boolean;
  name: string;
  description: string;
  error?: string;
}

import type { CustomSkillConfig } from '../../types/skills.js';

export type { CustomSkillConfig };

// ── Helpers ──

const resolveSkillStoragePaths = (username?: string): SkillStoragePaths | null => {
  if (!username) {
    return null;
  }

  const userPaths = getUserPaths(username);

  return {
    registryPath: userPaths.customSkillsPath,
    storePath: userPaths.skillsStorePath,
  };
};

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const normalizeProjectPath = (projectPath: string): string => projectPath.replaceAll('\\', '/');

const normalizeProjectPaths = (projectPaths?: string[]): string[] =>
  projectPaths?.map(projectPath => normalizeProjectPath(projectPath)) || [];

const getSkillDirectory = (storePath: string, skillId: string): string => path.join(storePath, skillId);

const findSkillMarkdownKey = (files: Record<string, Buffer>): string | undefined => {
  return Object.keys(files).find(relativePath => relativePath.toLowerCase().endsWith('skill.md'));
};

const ensureDirectory = (directoryPath: string): void => {
  if (!fs.existsSync(directoryPath)) {
    fs.mkdirSync(directoryPath, { recursive: true });
  }
};

const writeSkillFiles = (skillDirectory: string, files: Record<string, Buffer>): boolean => {
  let hasScripts = false;
  const skillDirectoryRoot = path.resolve(skillDirectory);

  for (const [relativePath, fileBuffer] of Object.entries(files)) {
    // Zip Slip guard: reject absolute entry names and any path that escapes the
    // skill directory (e.g. via ../ segments) before writing.
    if (path.isAbsolute(relativePath)) {
      log.warn(`Skipping skill file with absolute path: ${relativePath}`);
      continue;
    }

    const targetFilePath = path.resolve(skillDirectoryRoot, relativePath);
    const relativeToRoot = path.relative(skillDirectoryRoot, targetFilePath);
    if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
      log.warn(`Skipping skill file outside skill directory: ${relativePath}`);
      continue;
    }

    ensureDirectory(path.dirname(targetFilePath));
    fs.writeFileSync(targetFilePath, fileBuffer);

    if (!relativePath.toLowerCase().endsWith('skill.md')) {
      hasScripts = true;
    }
  }

  return hasScripts;
};

const copyDirectoryRecursive = (sourceDirectory: string, destinationDirectory: string): void => {
  ensureDirectory(destinationDirectory);

  const directoryEntries = fs.readdirSync(sourceDirectory, { withFileTypes: true });

  for (const directoryEntry of directoryEntries) {
    const sourcePath = path.join(sourceDirectory, directoryEntry.name);
    const destinationPath = path.join(destinationDirectory, directoryEntry.name);

    if (directoryEntry.isDirectory()) {
      copyDirectoryRecursive(sourcePath, destinationPath);
    } else {
      fs.copyFileSync(sourcePath, destinationPath);
    }
  }
};

const shouldDeploySkillToProject = (
  skillConfig: CustomSkillConfig,
  normalizedProjectPath: string,
): boolean => {
  return (
    skillConfig.scope === 'global'
    || (skillConfig.scope === 'project' && skillConfig.projects.includes(normalizedProjectPath))
  );
};

// ── Registry Persistence ──

export const loadCustomSkillsRegistry = (username?: string): Record<string, CustomSkillConfig> => {
  const skillStoragePaths = resolveSkillStoragePaths(username);

  if (!skillStoragePaths) {
    return {};
  }

  return safeReadJSON<Record<string, CustomSkillConfig>>(skillStoragePaths.registryPath, {});
};

export const saveCustomSkillsRegistry = (
  registryData: Record<string, CustomSkillConfig>,
  username?: string,
): void => {
  const skillStoragePaths = resolveSkillStoragePaths(username);

  if (!skillStoragePaths) {
    throw new Error('username is required to save registry');
  }

  safeWriteJSON(skillStoragePaths.registryPath, registryData);
};

// ── Validation ──

export const validateSkillMd = (content: string): SkillValidationResult => {
  const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);

  if (!frontmatterMatch) {
    return {
      valid: false,
      name: '',
      description: '',
      error: 'SKILL.md must start with YAML frontmatter (---\\n...\\n---)',
    };
  }

  const frontmatterBlock = frontmatterMatch[1];
  const nameMatch = frontmatterBlock.match(/^name:\s*(.+)$/m);
  const descriptionMatch = frontmatterBlock.match(/^description:\s*(.+)$/m);

  const skillName = nameMatch?.[1]?.trim() || '';
  const skillDescription = descriptionMatch?.[1]?.trim() || '';

  if (!skillName) {
    return {
      valid: false,
      name: skillName,
      description: skillDescription,
      error: 'SKILL.md frontmatter must include a "name" field',
    };
  }

  if (!skillDescription) {
    return {
      valid: false,
      name: skillName,
      description: skillDescription,
      error: 'SKILL.md frontmatter must include a "description" field',
    };
  }

  return {
    valid: true,
    name: skillName,
    description: skillDescription,
  };
};

// ── CRUD ──

export const addCustomSkill = (options: {
  name?: string;
  scope: 'global' | 'project';
  projects?: string[];
  files: Record<string, Buffer>;
  userId?: string;
}): CustomSkillConfig => {
  const skillStoragePaths = resolveSkillStoragePaths(options.userId);

  if (!skillStoragePaths) {
    throw new Error('username is required to add skills');
  }

  ensureDirectory(skillStoragePaths.storePath);

  const skillMarkdownKey = findSkillMarkdownKey(options.files);
  if (!skillMarkdownKey) {
    throw new Error('No SKILL.md found in uploaded files');
  }

  const skillMarkdownContent = options.files[skillMarkdownKey].toString('utf-8');
  const validation = validateSkillMd(skillMarkdownContent);

  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const skillId = slugify(options.name || validation.name);
  const customSkillRegistry = loadCustomSkillsRegistry(options.userId);

  if (customSkillRegistry[skillId]) {
    throw new Error(`A skill with id "${skillId}" already exists`);
  }

  const skillDirectory = getSkillDirectory(skillStoragePaths.storePath, skillId);
  ensureDirectory(skillDirectory);

  const hasScripts = writeSkillFiles(skillDirectory, options.files);
  const customSkillConfig: CustomSkillConfig = {
    id: skillId,
    name: validation.name,
    description: validation.description,
    scope: options.scope,
    projects: normalizeProjectPaths(options.projects),
    hasScripts,
    addedAt: new Date().toISOString(),
  };

  customSkillRegistry[skillId] = customSkillConfig;
  saveCustomSkillsRegistry(customSkillRegistry, options.userId);

  log.info(`Added skill: ${skillId} (scope: ${customSkillConfig.scope})`);
  return customSkillConfig;
};

export const removeCustomSkill = (id: string, username?: string): boolean => {
  const customSkillRegistry = loadCustomSkillsRegistry(username);

  if (!customSkillRegistry[id]) {
    return false;
  }

  const skillStoragePaths = resolveSkillStoragePaths(username);
  if (!skillStoragePaths) {
    throw new Error('username is required to remove skills');
  }

  const skillDirectory = getSkillDirectory(skillStoragePaths.storePath, id);
  if (fs.existsSync(skillDirectory)) {
    fs.rmSync(skillDirectory, { recursive: true, force: true });
  }

  delete customSkillRegistry[id];
  saveCustomSkillsRegistry(customSkillRegistry, username);

  log.info(`Removed skill: ${id}`);
  return true;
};

export const updateCustomSkill = (
  id: string,
  updates: { name?: string; scope?: 'global' | 'project'; projects?: string[] },
  username?: string,
): CustomSkillConfig | null => {
  const customSkillRegistry = loadCustomSkillsRegistry(username);
  const existingSkillConfig = customSkillRegistry[id];

  if (!existingSkillConfig) {
    return null;
  }

  if (updates.name !== undefined) existingSkillConfig.name = updates.name;
  if (updates.scope !== undefined) existingSkillConfig.scope = updates.scope;
  if (updates.projects !== undefined) existingSkillConfig.projects = normalizeProjectPaths(updates.projects);

  customSkillRegistry[id] = existingSkillConfig;
  saveCustomSkillsRegistry(customSkillRegistry, username);

  log.info(`Updated skill: ${id}`);
  return existingSkillConfig;
};

export const updateSkillContent = (
  id: string,
  content: string,
  username?: string,
): CustomSkillConfig => {
  const customSkillRegistry = loadCustomSkillsRegistry(username);
  const existingSkillConfig = customSkillRegistry[id];

  if (!existingSkillConfig) {
    throw new Error(`Custom skill not found: ${id}`);
  }

  const validation = validateSkillMd(content);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const skillStoragePaths = resolveSkillStoragePaths(username);
  if (!skillStoragePaths) {
    throw new Error('username is required to update skill content');
  }

  const skillMarkdownPath = path.join(skillStoragePaths.storePath, id, SKILL_MARKDOWN_FILE);
  fs.writeFileSync(skillMarkdownPath, content, 'utf-8');

  existingSkillConfig.name = validation.name;
  existingSkillConfig.description = validation.description;
  customSkillRegistry[id] = existingSkillConfig;
  saveCustomSkillsRegistry(customSkillRegistry, username);

  log.info(`Updated content for skill: ${id}`);
  return existingSkillConfig;
};

export const getCustomSkills = (username?: string): CustomSkillConfig[] => {
  return Object.values(loadCustomSkillsRegistry(username));
};

export const getCustomSkill = (id: string, username?: string): CustomSkillConfig | null => {
  const customSkillRegistry = loadCustomSkillsRegistry(username);
  return customSkillRegistry[id] || null;
};

// ── Deployment ──

export const deploySkillsToProject = async (projectPath: string, username?: string): Promise<void> => {
  const customSkillRegistry = loadCustomSkillsRegistry(username);
  const customSkillConfigs = Object.values(customSkillRegistry);

  if (customSkillConfigs.length === 0) {
    return;
  }

  const skillStoragePaths = resolveSkillStoragePaths(username);
  if (!skillStoragePaths) {
    return;
  }

  const normalizedProjectPath = normalizeProjectPath(projectPath);
  const projectSkillsDirectory = path.join(projectPath, PROJECT_SKILLS_DIRECTORY);

  let deployedSkillCount = 0;

  for (const customSkillConfig of customSkillConfigs) {
    if (!shouldDeploySkillToProject(customSkillConfig, normalizedProjectPath)) {
      continue;
    }

    const sourceSkillDirectory = getSkillDirectory(skillStoragePaths.storePath, customSkillConfig.id);

    if (!fs.existsSync(sourceSkillDirectory)) {
      log.warn(`Skill store dir missing for ${customSkillConfig.id}, skipping`);
      continue;
    }

    const deployedSkillDirectory = path.join(projectSkillsDirectory, customSkillConfig.id);
    copyDirectoryRecursive(sourceSkillDirectory, deployedSkillDirectory);
    deployedSkillCount++;
  }

  if (deployedSkillCount > 0) {
    log.info(`Deployed ${deployedSkillCount} skill(s) to ${normalizedProjectPath}/.opencode/skills/`);
  }
};

export const removeSkillFromProjects = (id: string, username?: string): void => {
  const customSkillRegistry = loadCustomSkillsRegistry(username);
  const customSkillConfig = customSkillRegistry[id];

  if (!customSkillConfig) {
    return;
  }

  const assignedProjectPaths = customSkillConfig.scope === 'project' ? customSkillConfig.projects : [];

  for (const projectPath of assignedProjectPaths) {
    const deployedSkillDirectory = path.join(projectPath, PROJECT_SKILLS_DIRECTORY, id);

    if (fs.existsSync(deployedSkillDirectory)) {
      fs.rmSync(deployedSkillDirectory, { recursive: true, force: true });
      log.debug(`Removed deployed skill ${id} from ${projectPath}`);
    }
  }
};
