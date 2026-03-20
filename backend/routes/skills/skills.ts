// routes/skills.ts
// CRUD routes for custom skills management

import type { FastifyRequest, FastifyReply } from 'fastify';
import AdmZip from 'adm-zip';
import path from 'path';
import fs from 'fs';
import { state } from '../../state.js';
import { getUserPaths } from '../../config.js';
import { loadAllSkills, loadSkill } from '../../services/skills/skills.js';
import {
  addCustomSkill,
  removeCustomSkill,
  updateCustomSkill,
  updateSkillContent,
  getCustomSkills,
  getCustomSkill,
  validateSkillMd,
  deploySkillsToProject,
  removeSkillFromProjects,
} from '../../services/skills/customSkills.js';
import { getRegisteredProjects } from '../../services/skills/projectRegistry.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SKILLS');

// ============================================
// POST /api/skills/custom — Upload a skill
// ============================================

export const addCustomSkillRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const parts = req.parts();
    const fields: Record<string, string> = {};
    const files: Record<string, Buffer> = {};
    let uploadedFileName = '';

    for await (const part of parts) {
      if (part.type === 'field') {
        fields[part.fieldname] = part.value as string;
      } else if (part.type === 'file') {
        const buffer = await part.toBuffer();
        uploadedFileName = part.filename;
        files[part.fieldname] = buffer;
      }
    }

    const scope = (fields.scope || 'global') as 'global' | 'project';
    const projects: string[] = fields.projects ? JSON.parse(fields.projects) : [];

    // Determine upload type and extract files
    const skillFiles: Record<string, Buffer> = {};

    // Get the uploaded file buffer (first file field)
    const fileBuffer = Object.values(files)[0];
    if (!fileBuffer) {
      return reply.code(400).send({ error: 'A file (SKILL.md or .zip) is required' });
    }

    if (uploadedFileName.endsWith('.zip')) {
      // ZIP upload — extract and find SKILL.md
      const zip = new AdmZip(fileBuffer);
      const entries = zip.getEntries();

      let skillMdFound = false;
      for (const entry of entries) {
        if (entry.isDirectory) continue;

        // Normalize entry name: strip leading directory if SKILL.md is one level deep
        let entryName = entry.entryName.replace(/\\/g, '/');

        // Check if SKILL.md (case-insensitive) is at root or one level deep
        const segments = entryName.split('/').filter(Boolean);
        const fileName = segments[segments.length - 1];
        const isSkillMd = fileName.toLowerCase() === 'skill.md';

        if (segments.length === 1) {
          // Root-level file — normalize skill.md to SKILL.md
          const key = isSkillMd ? 'SKILL.md' : entryName;
          skillFiles[key] = entry.getData();
        } else if (segments.length >= 2) {
          // One-level-deep or deeper — strip first directory prefix
          const relativePath = segments.slice(1).join('/');
          const key = isSkillMd ? relativePath.replace(/skill\.md$/i, 'SKILL.md') : relativePath;
          skillFiles[key] = entry.getData();
        }

        if (isSkillMd) {
          skillMdFound = true;
        }
      }

      if (!skillMdFound) {
        return reply.code(400).send({
          error: 'ZIP must contain a skill.md file at the root or one level deep',
        });
      }
    } else if (uploadedFileName.endsWith('.md')) {
      // Single SKILL.md upload
      skillFiles['SKILL.md'] = fileBuffer;
    } else {
      return reply.code(400).send({
        error: 'Unsupported file type. Upload a SKILL.md file or a .zip archive.',
      });
    }

    // Validate SKILL.md frontmatter (case-insensitive search)
    const skillMdKey = Object.keys(skillFiles).find((k) => k.toLowerCase().endsWith('skill.md'));
    if (!skillMdKey) {
      return reply.code(400).send({ error: 'No SKILL.md found in uploaded files' });
    }

    const skillMdContent = skillFiles[skillMdKey].toString('utf-8');
    const validation = validateSkillMd(skillMdContent);
    if (!validation.valid) {
      return reply.code(400).send({ error: validation.error });
    }

    const username = (req as any).authUser?.slug;
    // Add the skill (name derived from SKILL.md frontmatter)
    const config = addCustomSkill({ scope, projects, files: skillFiles, userId: username });

    // If a project is currently connected, deploy immediately
    if (state.currentFolderPath) {
      await deploySkillsToProject(state.currentFolderPath, username);
    }

    return { success: true, skill: config };
  } catch (err: any) {
    // Handle duplicate ID conflict
    if (err.message?.includes('already exists')) {
      return reply.code(409).send({ error: err.message });
    }
    log.error('Add custom skill error:', err);
    return reply.code(500).send({ error: err.message || 'Failed to add custom skill' });
  }
};

// ============================================
// GET /api/skills/custom — List all custom skills
// ============================================

export const getCustomSkillsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const username = (req as any).authUser?.slug;
  const skills = getCustomSkills(username);
  return { skills };
};

// ============================================
// GET /api/skills/custom/:id — Get single custom skill
// ============================================

interface SkillParams {
  id: string;
}

export const getCustomSkillRoute = async (
  req: FastifyRequest<{ Params: SkillParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const username = (req as any).authUser?.slug;
  const config = getCustomSkill(id, username);

  if (!config) {
    return reply.code(404).send({ error: `Custom skill not found: ${id}` });
  }

  // Read SKILL.md content for preview (per-user path when available)
  let content = '';
  const storePath = username ? getUserPaths(username).skillsStorePath : '';
  const skillMdPath = path.join(storePath, id, 'SKILL.md');
  if (fs.existsSync(skillMdPath)) {
    content = fs.readFileSync(skillMdPath, 'utf-8');
  }

  return { skill: config, content };
};

// ============================================
// PUT /api/skills/custom/:id — Update skill metadata
// ============================================

interface UpdateSkillBody {
  name?: string;
  scope?: 'global' | 'project';
  projects?: string[];
}

export const updateCustomSkillRoute = async (
  req: FastifyRequest<{ Params: SkillParams; Body: UpdateSkillBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { name, scope, projects } = req.body || {};

  const username = (req as any).authUser?.slug;
  const existing = getCustomSkill(id, username);
  if (!existing) {
    return reply.code(404).send({ error: `Custom skill not found: ${id}` });
  }

  const updated = updateCustomSkill(id, { name, scope, projects }, username);
  if (!updated) {
    return reply.code(500).send({ error: 'Failed to update custom skill' });
  }

  // If scope/projects changed and a project is connected, redeploy
  if (state.currentFolderPath) {
    await deploySkillsToProject(state.currentFolderPath, username);
  }

  return { success: true, skill: updated };
};

// ============================================
// DELETE /api/skills/custom/:id — Remove a skill
// ============================================

export const deleteCustomSkillRoute = async (
  req: FastifyRequest<{ Params: SkillParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const username = (req as any).authUser?.slug;

  const existing = getCustomSkill(id, username);
  if (!existing) {
    return reply.code(404).send({ error: `Custom skill not found: ${id}` });
  }

  // Remove deployed copies from project directories
  removeSkillFromProjects(id, username);

  // Remove from store and registry
  removeCustomSkill(id, username);

  log.info(`Deleted custom skill: ${id}`);
  return { success: true };
};

// ============================================
// PUT /api/skills/custom/:id/content — Update SKILL.md content
// ============================================

interface UpdateContentBody {
  content: string;
}

export const updateSkillContentRoute = async (
  req: FastifyRequest<{ Params: SkillParams; Body: UpdateContentBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { content } = req.body || {};

  if (!content || typeof content !== 'string') {
    return reply.code(400).send({ error: 'content is required' });
  }

  try {
    const username = (req as any).authUser?.slug;
    const updated = updateSkillContent(id, content, username);

    // Redeploy if project connected
    if (state.currentFolderPath) {
      await deploySkillsToProject(state.currentFolderPath, username);
    }

    return { success: true, skill: updated };
  } catch (err: any) {
    if (err.message?.includes('not found')) {
      return reply.code(404).send({ error: err.message });
    }
    if (err.message?.includes('must')) {
      return reply.code(400).send({ error: err.message });
    }
    log.error('Update content error:', err);
    return reply.code(500).send({ error: err.message || 'Failed to update skill content' });
  }
};

// ============================================
// GET /api/skills/:name/content — Get skill SKILL.md content by name
// ============================================

interface SkillNameParams {
  name: string;
}

export const getSkillContentRoute = async (
  req: FastifyRequest<{ Params: SkillNameParams }>,
  reply: FastifyReply
) => {
  const { name } = req.params;
  const skill = loadSkill(name);

  if (!skill) {
    return reply.code(404).send({ error: `Skill not found: ${name}` });
  }

  return { name: skill.name, description: skill.description, content: skill.content };
};

// ============================================
// GET /api/skills/all — List ALL skills (built-in + custom)
// ============================================

export const getAllSkillsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const username = (req as any).authUser?.slug;
  const allSkills = loadAllSkills(username).map((s) => ({
    name: s.name,
    description: s.description,
    isCustom: s.isCustom ?? false,
  }));

  const custom = getCustomSkills(username).map((s) => ({
    name: s.name,
    description: s.description,
    isCustom: true as const,
    scope: s.scope,
    projects: s.projects,
    id: s.id,
  }));

  // Built-in only from loadAllSkills, custom with full metadata separately
  const builtInOnly = allSkills.filter((s) => !s.isCustom);
  return { skills: [...builtInOnly, ...custom] };
};

// ============================================
// GET /api/skills/projects — List registered project folders
// ============================================

export const getSkillProjectsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const username = (req as any).authUser?.slug;
  const projects = getRegisteredProjects(username);
  return { projects };
};
