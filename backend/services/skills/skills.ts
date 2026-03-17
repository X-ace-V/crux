// services/skills.ts
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadCustomSkillsRegistry } from './customSkills.js';
import { getUserPaths } from '../../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Bundled skills location (in our backend codebase)
const SKILLS_DIR = path.join(__dirname, '..', '..', 'skills');

export interface Skill {
  name: string;
  description: string;
  content: string;
  isCustom?: boolean;
}

/**
 * Parse YAML frontmatter from SKILL.md
 */
const parseFrontmatter = (content: string): { name: string; description: string; body: string } => {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  
  if (!match) {
    return { name: '', description: '', body: content };
  }

  const frontmatter = match[1];
  const body = match[2];

  const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
  const descMatch = frontmatter.match(/^description:\s*(.+)$/m);

  return {
    name: nameMatch?.[1]?.trim() || '',
    description: descMatch?.[1]?.trim() || '',
    body: body.trim(),
  };
};

/**
 * Load a single skill by name (checks built-in first, then custom)
 */
export const loadSkill = (skillName: string): Skill | null => {
  // Check built-in skills first
  const builtInDir = path.join(SKILLS_DIR, skillName);
  const builtInPath = path.join(builtInDir, 'SKILL.md');

  if (fs.existsSync(builtInPath)) {
    try {
      const content = fs.readFileSync(builtInPath, 'utf-8');
      const { name, description, body } = parseFrontmatter(content);
      const resolvedBody = body.replaceAll('{{SKILL_DIR}}', builtInDir.replaceAll('\\', '/'));
      return { name: name || skillName, description, content: resolvedBody };
    } catch (error) {
      console.error(`[SKILLS] Failed to load built-in ${skillName}:`, error);
      return null;
    }
  }

  // Custom skills are per-user — skip if no username context
  const customDir = '';
  const customPath = '';
  // Note: loadSkill doesn't have username context — custom skills loaded via loadAllSkills instead

  if (fs.existsSync(customPath)) {
    try {
      const content = fs.readFileSync(customPath, 'utf-8');
      const { name, description, body } = parseFrontmatter(content);
      const resolvedBody = body.replaceAll('{{SKILL_DIR}}', customDir.replaceAll('\\', '/'));
      return { name: name || skillName, description, content: resolvedBody, isCustom: true };
    } catch (error) {
      console.error(`[SKILLS] Failed to load custom ${skillName}:`, error);
      return null;
    }
  }

  console.warn(`[SKILLS] Skill not found: ${skillName}`);
  return null;
};

/**
 * Load a skill for an active session: copies asset files (scripts, templates)
 * into {sessionCwd}/.crux-skills/{skillName}/ and replaces {{SKILL_DIR}}
 * with a relative path so the AI never sees absolute backend paths.
 */
export const loadSkillForSession = (skillName: string, sessionCwd: string): Skill | null => {
  // Locate the skill source directory (built-in first, then custom)
  let sourceDir: string | null = null;
  let isCustom = false;

  const builtInDir = path.join(SKILLS_DIR, skillName);
  const builtInPath = path.join(builtInDir, 'SKILL.md');

  if (fs.existsSync(builtInPath)) {
    sourceDir = builtInDir;
  }
  // Custom skill lookup would go here if custom skills gain username context

  if (!sourceDir) {
    console.warn(`[SKILLS] Skill not found: ${skillName}`);
    return null;
  }

  const skillMdPath = path.join(sourceDir, 'SKILL.md');

  try {
    const content = fs.readFileSync(skillMdPath, 'utf-8');
    const { name, description, body } = parseFrontmatter(content);

    // Copy non-SKILL.md assets into the session sandbox
    const sandboxSkillDir = path.join(sessionCwd, '.crux-skills', skillName);
    copySkillAssets(sourceDir, sandboxSkillDir);

    // Replace {{SKILL_DIR}} with a relative path (no absolute backend path leaks)
    const relativePath = `./.crux-skills/${skillName}`;
    const resolvedBody = body.replaceAll('{{SKILL_DIR}}', relativePath);

    return { name: name || skillName, description, content: resolvedBody, isCustom };
  } catch (error) {
    console.error(`[SKILLS] Failed to load skill for session ${skillName}:`, error);
    return null;
  }
};

/**
 * Copy skill asset files (scripts, templates) from source to destination.
 * Skips SKILL.md itself — only copies supporting files.
 */
const copySkillAssets = (sourceDir: string, destDir: string): void => {
  if (!fs.existsSync(sourceDir)) return;

  const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    // Skip SKILL.md — it's not an asset the AI needs on disk
    if (entry.name.toUpperCase() === 'SKILL.MD') continue;

    const srcPath = path.join(sourceDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      fs.mkdirSync(destPath, { recursive: true });
      copySkillAssets(srcPath, destPath);
    } else {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
    }
  }
};

/**
 * Load all skills (built-in + custom from skills-store)
 */
export const loadAllSkills = (userId?: string): Skill[] => {
  const skills: Skill[] = [];

  // Load built-in skills
  if (fs.existsSync(SKILLS_DIR)) {
    const dirs = fs.readdirSync(SKILLS_DIR);
    for (const dir of dirs) {
      const skillDir = path.join(SKILLS_DIR, dir);
      const skillPath = path.join(skillDir, 'SKILL.md');
      if (!fs.existsSync(skillPath)) continue;

      try {
        const content = fs.readFileSync(skillPath, 'utf-8');
        const { name, description, body } = parseFrontmatter(content);
        const resolvedBody = body.replaceAll('{{SKILL_DIR}}', skillDir.replaceAll('\\', '/'));
        skills.push({ name: name || dir, description, content: resolvedBody });
      } catch (error) {
        console.error(`[SKILLS] Failed to load built-in ${dir}:`, error);
      }
    }
  }

  // Load custom skills from per-user skills-store (skipped without username)
  if (!userId) return skills;
  const registry = loadCustomSkillsRegistry(userId);
  const { skillsStorePath } = getUserPaths(userId);
  for (const [id, config] of Object.entries(registry)) {
    const customDir = path.join(skillsStorePath, id);
    const customPath = path.join(customDir, 'SKILL.md');
    if (!fs.existsSync(customPath)) continue;

    try {
      const content = fs.readFileSync(customPath, 'utf-8');
      const { name, description, body } = parseFrontmatter(content);
      const resolvedBody = body.replaceAll('{{SKILL_DIR}}', customDir.replaceAll('\\', '/'));
      skills.push({
        name: name || config.name,
        description: description || config.description,
        content: resolvedBody,
        isCustom: true,
      });
    } catch (error) {
      console.error(`[SKILLS] Failed to load custom ${id}:`, error);
    }
  }

  console.log(`[SKILLS] Loaded ${skills.length} skills (${Object.keys(registry).length} custom)`);
  return skills;
};