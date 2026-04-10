// routes/memory.ts
// User-facing endpoints for memory management (forget + introspection).
// All endpoints require authentication and operate on the authenticated user's data.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { forgetSession, forgetByTag, forgetAllUserMemory } from '../services/ai/memoryForget.js';
import { getAllUserTags } from '../services/storage/database.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('MEMORY_ROUTES');

// ── GET /api/memory/tags — List all tags for the user (for frontend tag picker) ──

export const listTagsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  try {
    const tags = await getAllUserTags();
    return { tags };
  } catch (error) {
    log.error('Failed to list tags:', error);
    return reply.code(500).send({ error: 'Failed to list tags' });
  }
};

// ── DELETE /api/memory/sessions/:id — Forget one session's memory ──

export const forgetSessionRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  const { id } = req.params;
  if (!id) return reply.code(400).send({ error: 'Session ID required' });

  try {
    const deleted = await forgetSession(id, username);
    if (!deleted) {
      return reply.code(404).send({ error: 'No memory found for this session' });
    }
    return { success: true, sessionId: id };
  } catch (error) {
    log.error(`Failed to forget session ${id}:`, error);
    return reply.code(500).send({ error: 'Failed to forget session' });
  }
};

// ── DELETE /api/memory/tags/:tag — Forget all sessions with a given tag ──

export const forgetByTagRoute = async (
  req: FastifyRequest<{ Params: { tag: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  const { tag } = req.params;
  if (!tag) return reply.code(400).send({ error: 'Tag required' });

  try {
    const count = await forgetByTag(tag, username);
    if (count === 0) {
      return reply.code(404).send({ error: `No sessions found with tag "${tag}"` });
    }
    return { success: true, tag, sessionsAffected: count };
  } catch (error) {
    log.error(`Failed to forget tag ${tag}:`, error);
    return reply.code(500).send({ error: 'Failed to forget by tag' });
  }
};

// ── DELETE /api/memory — Forget ALL user memory (with 24h buffer) ──

export const forgetAllRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  try {
    const { deleted, buffered } = await forgetAllUserMemory(username);
    return {
      success: true,
      deleted,
      buffered,
      message: buffered > 0
        ? `Deleted ${deleted} gist(s). ${buffered} recent session(s) within the 24h buffer were preserved.`
        : `Deleted ${deleted} gist(s). All memory cleared.`,
    };
  } catch (error) {
    log.error('Failed to forget all memory:', error);
    return reply.code(500).send({ error: 'Failed to forget all memory' });
  }
};
