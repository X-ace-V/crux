// services/customSkills.ts
// Core service for custom skill management

import fs from 'fs';
import path from 'path';
import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';

/** Resolve paths — per-user (returns null if no username provided) */
const resolveSkillPaths = (username?: string) => {
  if (!username) return null;
  const paths = getUserPaths(username);
  return { registryPath: paths.customSkillsPath, storePath: paths.skillsStorePath, dataDir: paths.userDir };
};

export interface CustomSkillConfig {
  id: string;
  name: string;
  description: string;
  scope: 'global' | 'project';
  projects: string[];
  hasScripts: boolean;
  addedAt: string;
}

// ============================================
// Registry persistence
// ============================================

// Per-user dirs are created by ensureUserDataDir — no global dir creation needed

export const loadCustomSkillsRegistry = (userId?: string): Record<string, CustomSkillConfig> => {
  const resolved = resolveSkillPaths(userId);
  if (!resolved) return {};
  return safeReadJSON<Record<string, CustomSkillConfig>>(resolved.registryPath, {});
};

export const saveCustomSkillsRegistry = (data: Record<string, CustomSkillConfig>, userId?: string): void => {
  const resolved = resolveSkillPaths(userId);
  if (!resolved) throw new Error('[CustomSkills] username is required to save registry');
  safeWriteJSON(resolved.registryPath, data);
};

// ============================================
// Validation
// ============================================

/** Slugify a name into a valid skill ID */
const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Parse and validate SKILL.md frontmatter.
 * Returns { valid, name, description, error? }
 */
export const validateSkillMd = (
  content: string
): { valid: boolean; name: string; description: string; error?: string } => {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { valid: false, name: '', description: '', error: 'SKILL.md must start with YAML frontmatter (---\\n...\\n---)' };
  }

  const frontmatter = match[1];
  const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
  const descMatch = frontmatter.match(/^description:\s*(.+)$/m);

  const name = nameMatch?.[1]?.trim() || '';
  const description = descMatch?.[1]?.trim() || '';

  if (!name) {
    return { valid: false, name, description, error: 'SKILL.md frontmatter must include a "name" field' };
  }
  if (!description) {
    return { valid: false, name, description, error: 'SKILL.md frontmatter must include a "description" field' };
  }

  return { valid: true, name, description };
};

// ============================================
// CRUD operations
// ============================================

/**
 * Add a custom skill.
 * `files` is a map of relative paths → Buffer content (e.g. { "SKILL.md": Buffer, "scripts/helper.cjs": Buffer }).
 */
export const addCustomSkill = (opts: {
  name?: string;
  scope: 'global' | 'project';
  projects?: string[];
  files: Record<string, Buffer>;
  userId?: string;
}): CustomSkillConfig => {
  const resolved = resolveSkillPaths(opts.userId);
  if (!resolved) throw new Error('[CustomSkills] username is required to add skills');
  const { storePath } = resolved;
  if (!fs.existsSync(storePath)) fs.mkdirSync(storePath, { recursive: true });

  // Read SKILL.md from files and derive name (case-insensitive)
  const skillMdKey = Object.keys(opts.files).find((k) => k.toLowerCase().endsWith('skill.md'));
  if (!skillMdKey) {
    throw new Error('No SKILL.md found in uploaded files');
  }

  const skillMdContent = opts.files[skillMdKey].toString('utf-8');
  const validation = validateSkillMd(skillMdContent);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  // Derive ID from SKILL.md frontmatter name (or optional override)
  const id = slugify(opts.name || validation.name);

  // Check for duplicate ID
  const registry = loadCustomSkillsRegistry(opts.userId);
  if (registry[id]) {
    throw new Error(`A skill with id "${id}" already exists`);
  }

  // Create skill directory and write files
  const skillDir = path.join(storePath, id);
  if (!fs.existsSync(skillDir)) {
    fs.mkdirSync(skillDir, { recursive: true });
  }

  let hasScripts = false;
  for (const [relativePath, buffer] of Object.entries(opts.files)) {
    const filePath = path.join(skillDir, relativePath);
    const fileDir = path.dirname(filePath);
    if (!fs.existsSync(fileDir)) {
      fs.mkdirSync(fileDir, { recursive: true });
    }
    fs.writeFileSync(filePath, buffer);
    if (!relativePath.toLowerCase().endsWith('skill.md')) {
      hasScripts = true;
    }
  }

  const config: CustomSkillConfig = {
    id,
    name: validation.name,
    description: validation.description,
    scope: opts.scope,
    projects: opts.projects?.map((p) => p.replaceAll('\\', '/')) || [],
    hasScripts,
    addedAt: new Date().toISOString(),
  };

  registry[id] = config;
  saveCustomSkillsRegistry(registry, opts.userId);

  console.log(`[CustomSkills] Added skill: ${id} (scope: ${config.scope})`);
  return config;
};

/**
 * Remove a custom skill from store and registry.
 */
export const removeCustomSkill = (id: string, userId?: string): boolean => {
  const registry = loadCustomSkillsRegistry(userId);
  if (!registry[id]) return false;

  const resolved = resolveSkillPaths(userId);
  if (!resolved) throw new Error('[CustomSkills] username is required to remove skills');
  const { storePath } = resolved;
  // Remove from skills-store
  const skillDir = path.join(storePath, id);
  if (fs.existsSync(skillDir)) {
    fs.rmSync(skillDir, { recursive: true, force: true });
  }

  // Remove from registry
  delete registry[id];
  saveCustomSkillsRegistry(registry, userId);

  console.log(`[CustomSkills] Removed skill: ${id}`);
  return true;
};

/**
 * Update skill metadata (scope, projects). Does NOT re-upload files.
 */
export const updateCustomSkill = (
  id: string,
  updates: { name?: string; scope?: 'global' | 'project'; projects?: string[] },
  userId?: string,
): CustomSkillConfig | null => {
  const registry = loadCustomSkillsRegistry(userId);
  if (!registry[id]) return null;

  const existing = registry[id];
  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.scope !== undefined) existing.scope = updates.scope;
  if (updates.projects !== undefined) existing.projects = updates.projects.map((p) => p.replaceAll('\\', '/'));

  registry[id] = existing;
  saveCustomSkillsRegistry(registry, userId);

  console.log(`[CustomSkills] Updated skill: ${id}`);
  return existing;
};

/**
 * Update SKILL.md content for a custom skill. Validates frontmatter and updates registry name/description.
 */
export const updateSkillContent = (
  id: string,
  content: string,
  userId?: string,
): CustomSkillConfig => {
  const registry = loadCustomSkillsRegistry(userId);
  if (!registry[id]) {
    throw new Error(`Custom skill not found: ${id}`);
  }

  // Validate new content
  const validation = validateSkillMd(content);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  // Write updated SKILL.md
  const resolved = resolveSkillPaths(userId);
  if (!resolved) throw new Error('[CustomSkills] username is required to update skill content');
  const { storePath } = resolved;
  const skillMdPath = path.join(storePath, id, 'SKILL.md');
  fs.writeFileSync(skillMdPath, content, 'utf-8');

  // Update registry with new name/description from frontmatter
  const existing = registry[id];
  existing.name = validation.name;
  existing.description = validation.description;
  registry[id] = existing;
  saveCustomSkillsRegistry(registry, userId);

  console.log(`[CustomSkills] Updated content for skill: ${id}`);
  return existing;
};

/**
 * Get all custom skill configs as array.
 */
export const getCustomSkills = (userId?: string): CustomSkillConfig[] => {
  const registry = loadCustomSkillsRegistry(userId);
  return Object.values(registry);
};

/**
 * Get a single custom skill config by id.
 */
export const getCustomSkill = (id: string, userId?: string): CustomSkillConfig | null => {
  const registry = loadCustomSkillsRegistry(userId);
  return registry[id] || null;
};

// ============================================
// Deployment
// ============================================

/**
 * Copy a directory recursively.
 */
const copyDirRecursive = (src: string, dest: string): void => {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
};

/**
 * Deploy matching custom skills to a project's .opencode/skills/ directory.
 * Called during POST /api/init before OpenCode spawns.
 */
export const deploySkillsToProject = async (projectPath: string, userId?: string): Promise<void> => {
  const registry = loadCustomSkillsRegistry(userId);
  const skills = Object.values(registry);
  if (skills.length === 0) return;

  const normalizedProject = projectPath.replaceAll('\\', '/');
  const targetDir = path.join(projectPath, '.opencode', 'skills');

  let deployedCount = 0;

  for (const skill of skills) {
    const shouldDeploy =
      skill.scope === 'global' ||
      (skill.scope === 'project' && skill.projects.includes(normalizedProject));

    if (!shouldDeploy) continue;

    const deployResolved = resolveSkillPaths(userId);
    if (!deployResolved) continue;
    const { storePath: deployStorePath } = deployResolved;
    const srcDir = path.join(deployStorePath, skill.id);
    if (!fs.existsSync(srcDir)) {
      console.warn(`[CustomSkills] Skill store dir missing for ${skill.id}, skipping`);
      continue;
    }

    const destDir = path.join(targetDir, skill.id);
    copyDirRecursive(srcDir, destDir);
    deployedCount++;
  }

  if (deployedCount > 0) {
    console.log(`[CustomSkills] Deployed ${deployedCount} skill(s) to ${normalizedProject}/.opencode/skills/`);
  }
};

/**
 * Remove deployed copies of a skill from all its assigned project paths.
 * Called when deleting a skill.
 */
export const removeSkillFromProjects = (id: string, userId?: string): void => {
  const registry = loadCustomSkillsRegistry(userId);
  const skill = registry[id];
  if (!skill) return;

  // For global skills we can't know all project paths, so we only clean project-specific ones
  const projectPaths = skill.scope === 'project' ? skill.projects : [];

  for (const projectPath of projectPaths) {
    const deployedDir = path.join(projectPath, '.opencode', 'skills', id);
    if (fs.existsSync(deployedDir)) {
      fs.rmSync(deployedDir, { recursive: true, force: true });
      console.log(`[CustomSkills] Removed deployed skill ${id} from ${projectPath}`);
    }
  }
};
