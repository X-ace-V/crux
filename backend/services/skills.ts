// services/skills.ts
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Bundled skills location (in our backend codebase)
const SKILLS_DIR = path.join(__dirname, '..', 'skills');

export interface Skill {
  name: string;
  description: string;
  content: string;
}

/**
 * Parse YAML frontmatter from SKILL.md
 */
const parseFrontmatter = (content: string): { name: string; description: string; body: string } => {
  const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  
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
 * Load a single skill by name
 */
export const loadSkill = (skillName: string): Skill | null => {
  const skillDir = path.join(SKILLS_DIR, skillName);
  const skillPath = path.join(skillDir, 'SKILL.md');

  if (!fs.existsSync(skillPath)) {
    console.warn(`[SKILLS] Skill not found: ${skillName}`);
    return null;
  }

  try {
    const content = fs.readFileSync(skillPath, 'utf-8');
    const { name, description, body } = parseFrontmatter(content);

    // Replace {{SKILL_DIR}} with actual absolute path
    const resolvedBody = body.replaceAll('{{SKILL_DIR}}', skillDir.replaceAll('\\', '/'));

    return {
      name: name || skillName,
      description,
      content: resolvedBody,
    };
  } catch (error) {
    console.error(`[SKILLS] Failed to load ${skillName}:`, error);
    return null;
  }
};

/**
 * Load all bundled skills
 */
export const loadAllSkills = (): Skill[] => {
  if (!fs.existsSync(SKILLS_DIR)) {
    console.warn(`[SKILLS] Skills directory not found: ${SKILLS_DIR}`);
    return [];
  }

  const skills: Skill[] = [];
  const dirs = fs.readdirSync(SKILLS_DIR);

  for (const dir of dirs) {
    const skill = loadSkill(dir);
    if (skill) {
      skills.push(skill);
    }
  }

  console.log(`[SKILLS] Loaded ${skills.length} skills`);
  return skills;
};