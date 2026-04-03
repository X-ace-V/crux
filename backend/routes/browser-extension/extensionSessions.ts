// routes/browser-extension/extensionSessions.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { getSessionForUser } from '../../services/browser-extension/extensionState.js';
import { destroyExtensionSession } from '../../services/browser-extension/extensionSessionManager.js';
import {
  listSessionsPaginated,
  getSession as getDbSession,
  deleteSessionFromDb,
  deleteMessagesForSession,
  getMessagesWithParts,
} from '../../services/browser-extension/extensionDb.js';
import { getImageAsBase64 } from '../upload.js';

// ── Pagination ──
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const DEFAULT_HISTORY_PAGE_SIZE = 50;
const MAX_HISTORY_PAGE_SIZE = 200;

// GET /agent/sessions — paginated, from persistent DB
export const listSessionsRoute = async (
  req: FastifyRequest<{ Querystring: { limit?: string; cursor?: string; search?: string } }>,
  _reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return { sessions: [], hasMore: false };

  const limit = Math.min(Math.max(parseInt(req.query.limit || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const cursor = req.query.cursor || undefined;
  const search = req.query.search?.trim() || undefined;

  const { sessions, hasMore } = listSessionsPaginated(username, limit, cursor, search);

  const nextCursor = hasMore && sessions.length > 0
    ? sessions[sessions.length - 1].updatedAt
    : null;

  return { sessions, nextCursor, hasMore };
};

// GET /agent/sessions/:sessionId
export const getSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const { sessionId } = req.params;

  const inMemorySession = getSessionForUser(sessionId, username);
  if (inMemorySession) {
    return {
      session: {
        id: inMemorySession.id,
        projectId: inMemorySession.projectId,
        title: inMemorySession.title,
        name: inMemorySession.name,
        engineName: inMemorySession.engineName,
        model: inMemorySession.model,
        provider: inMemorySession.provider,
        messageCount: inMemorySession.messages.length,
        createdAt: inMemorySession.createdAt,
        updatedAt: inMemorySession.updatedAt,
      },
    };
  }

  const dbSession = getDbSession(username, sessionId);
  if (dbSession) {
    return { session: dbSession };
  }

  return reply.code(404).send({ error: 'Session not found' });
};

// DELETE /agent/sessions/:sessionId
export const deleteSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const { sessionId } = req.params;

  // Only destroy if this user owns the in-memory session
  const owned = getSessionForUser(sessionId, username);
  if (owned) {
    await destroyExtensionSession(sessionId);
  }

  deleteSessionFromDb(username, sessionId);

  return { success: true };
};

// POST /agent/sessions/:sessionId/reset
export const resetSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const { sessionId } = req.params;

  const extensionSession = getSessionForUser(sessionId, username);
  if (!extensionSession) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  const deletedCount = extensionSession.messages.length;
  extensionSession.messages = [];
  extensionSession.streamBuffer = '';
  extensionSession.activeRequestId = null;

  deleteMessagesForSession(username, sessionId);

  return {
    session: {
      id: extensionSession.id,
      name: extensionSession.name,
      engineName: extensionSession.engineName,
    },
    deletedMessages: deletedCount,
  };
};

// GET /agent/sessions/:sessionId/history — cursor-paginated messages with full parts
export const historyRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string }; Querystring: { limit?: string; cursor?: string } }>,
  _reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return { messages: [], hasMore: false };
  const { sessionId } = req.params;
  const limit = Math.min(Math.max(parseInt(req.query.limit || String(DEFAULT_HISTORY_PAGE_SIZE), 10) || DEFAULT_HISTORY_PAGE_SIZE, 1), MAX_HISTORY_PAGE_SIZE);

  const { messages, hasMore } = getMessagesWithParts(username, sessionId, limit);

  for (const message of messages) {
    if (message.role !== 'user' || !message.metadata) continue;
    try {
      const meta = typeof message.metadata === 'string' ? JSON.parse(message.metadata) : message.metadata;
      if (!meta.images || !Array.isArray(meta.images)) continue;
      const enriched = await Promise.all(
        meta.images.map(async (img: any) => {
          const data = await getImageAsBase64(img.id, username);
          return {
            id: img.id,
            name: img.name || '',
            mimeType: data?.mimeType || 'image/png',
            url: data ? `data:${data.mimeType};base64,${data.data}` : undefined,
          };
        }),
      );
      (message as any).images = enriched.filter((image: any) => image.url);
    } catch { /* skip */ }
  }

  for (const message of messages) {
    if (message.role !== 'assistant' || !message.parts) continue;
    for (const part of message.parts) {
      if (part.type !== 'tool' || !part.data?.screenshotId) continue;
      try {
        const data = await getImageAsBase64(part.data.screenshotId, username);
        if (data) {
          part.data.screenshotDataUrl = `data:${data.mimeType};base64,${data.data}`;
        }
      } catch { /* skip */ }
    }
  }

  const nextCursor = hasMore && messages.length > 0
    ? messages[messages.length - 1].createdAt
    : null;
  return { messages, nextCursor, hasMore };
};

// GET /agent/sessions/:sessionId/claude-info
export const claudeInfoRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const { sessionId } = req.params;

  const extensionSession = getSessionForUser(sessionId, username);
  if (!extensionSession) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  let tools: string[] = [];
  if (extensionSession.opencodeState?.client) {
    try {
      const result = await extensionSession.opencodeState.client.tool.ids();
      tools = ((result.data as string[]) || []).filter(toolId =>
        toolId.startsWith('mcp_chrome-browser_') || toolId.startsWith('chrome-browser_'),
      );
    } catch {}
  }

  return {
    sessionId,
    engineName: extensionSession.engineName,
    managementInfo: {
      model: extensionSession.model,
      provider: extensionSession.provider,
      tools,
    },
  };
};
