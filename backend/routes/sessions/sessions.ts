// routes/sessions.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import {
  createSession,
  getSession,
  getAllSessions,
  getSessionsPaginated,
  updateSession,
  deleteSession,
  getMessages,
} from '../../services/storage/database.js';
import { stopSession as smStopSession, getSession as smGetSession } from '../../services/session/sessionManager.js';
import { getUserPaths } from '../../config.js';

// GET /api/sessions - List sessions (paginated, searchable)
export const listSessionsRoute = async (
  req: FastifyRequest<{ Querystring: { limit?: string; cursor?: string; search?: string } }>,
  reply: FastifyReply
) => {
  try {
    const rawLimit = Math.min(Math.max(parseInt(req.query.limit || '20', 10) || 20, 1), 100);
    const cursor = req.query.cursor || undefined;
    const search = req.query.search?.trim() || undefined;

    const { sessions, hasMore } = await getSessionsPaginated(rawLimit, cursor, search);

    const sessionList = sessions.map((s: any) => ({
      id: s.id,
      title: s.title,
      mode: s.mode,
      folderPath: s.folderPath,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messageCount: s.messageCount ?? 0,
      firstMessage: s.firstMessage ?? null,
      isActive: !!smGetSession(s.id),
    }));

    const nextCursor = hasMore && sessionList.length > 0
      ? sessionList[sessionList.length - 1].createdAt
      : null;

    return { sessions: sessionList, nextCursor, hasMore };
  } catch (error) {
    console.error('[SESSIONS] List error:', error);
    return reply.code(500).send({ error: 'Failed to list sessions' });
  }
};

// POST /api/sessions - Create new session
interface CreateSessionBody {
  id: string;
  mode?: 'sandbox' | 'opencode';
  folderPath?: string;
}

export const createSessionRoute = async (
  req: FastifyRequest<{ Body: CreateSessionBody }>,
  reply: FastifyReply
) => {
  const { id, mode = 'sandbox', folderPath = null } = req.body;

  if (!id) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  try {
    // Check if session already exists
    const existing = await getSession(id);
    if (existing) {
      return { session: existing, created: false };
    }

    const session = await createSession(id, mode, folderPath);
    return { session, created: true };
  } catch (error) {
    console.error('[SESSIONS] Create error:', error);
    return reply.code(500).send({ error: 'Failed to create session' });
  }
};

// GET /api/sessions/:id - Get session with messages
interface SessionParams {
  id: string;
}

export const getSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    const session = await getSession(id);

    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    return { session };
  } catch (error) {
    console.error('[SESSIONS] Get error:', error);
    return reply.code(500).send({ error: 'Failed to get session' });
  }
};

// PATCH /api/sessions/:id - Update session (title, etc.)
interface UpdateSessionBody {
  title?: string;
  mode?: 'sandbox' | 'opencode';
  folderPath?: string;
  opencodeSessionId?: string;
}

export const updateSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams; Body: UpdateSessionBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const updates = req.body;

  try {
    const session = await updateSession(id, updates);

    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    return { session };
  } catch (error) {
    console.error('[SESSIONS] Update error:', error);
    return reply.code(500).send({ error: 'Failed to update session' });
  }
};

// DELETE /api/sessions/:id - Delete session
export const deleteSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    // Resolve the actual sandbox path before stopping the session (which clears state)
    const sessionState = smGetSession(id);
    let actualSandboxPath: string | null = sessionState?.sandboxPath ?? null;

    // Stop the OpenCode server if running
    if (sessionState) {
      await smStopSession(id);
      console.log(`[SESSIONS] Stopped running session: ${id}`);
    }

    // If we didn't get sandboxPath from running state, check the DB
    if (!actualSandboxPath) {
      const dbSession = await getSession(id);
      actualSandboxPath = dbSession?.sandboxPath ?? null;
    }

    // Final fallback: reconstruct from session ID (check per-user dir first, then global)
    if (!actualSandboxPath) {
      const username = (req as any).authUser?.slug;
      if (username) {
        const userFallback = path.join(getUserPaths(username).sandboxesDir, id);
        if (fs.existsSync(userFallback)) {
          actualSandboxPath = userFallback;
        }
      }
    }

    // Clean up sandbox directory
    if (actualSandboxPath && fs.existsSync(actualSandboxPath)) {
      fs.rmSync(actualSandboxPath, { recursive: true, force: true });
      console.log(`[SESSIONS] Cleaned up sandbox dir: ${actualSandboxPath}`);
    }

    const deleted = await deleteSession(id);

    if (!deleted) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    return { success: true };
  } catch (error) {
    console.error('[SESSIONS] Delete error:', error);
    return reply.code(500).send({ error: 'Failed to delete session' });
  }
};

// GET /api/sessions/:id/messages - Get messages only
export const getMessagesRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    const session = await getSession(id);

    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    const messages = await getMessages(id);
    return { messages };
  } catch (error) {
    console.error('[SESSIONS] Get messages error:', error);
    return reply.code(500).send({ error: 'Failed to get messages' });
  }
};
