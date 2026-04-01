// routes/browser-extension/extensionSessions.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { agentState } from '../../services/browser-extension/agentState.js';
import { destroyAgentSession } from '../../services/browser-extension/agentSessionManager.js';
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
  const { sessionId } = req.params;

  const memSession = agentState.sessions.get(sessionId);
  if (memSession) {
    return {
      session: {
        id: memSession.id,
        projectId: memSession.projectId,
        title: memSession.title,
        name: memSession.name,
        engineName: memSession.engineName,
        model: memSession.model,
        provider: memSession.provider,
        messageCount: memSession.messages.length,
        createdAt: memSession.createdAt,
        updatedAt: memSession.updatedAt,
      },
    };
  }

  if (username) {
    const dbSession = getDbSession(username, sessionId);
    if (dbSession) {
      return { session: dbSession };
    }
  }

  return reply.code(404).send({ error: 'Session not found' });
};

// DELETE /agent/sessions/:sessionId
export const deleteSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  _reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  const { sessionId } = req.params;

  if (agentState.sessions.has(sessionId)) {
    await destroyAgentSession(sessionId);
  }

  if (username) {
    deleteSessionFromDb(username, sessionId);
  }

  return { success: true };
};

// POST /agent/sessions/:sessionId/reset
export const resetSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  const { sessionId } = req.params;
  const session = agentState.sessions.get(sessionId);

  if (!session) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  const deletedCount = session.messages.length;
  session.messages = [];
  session.streamBuffer = '';
  session.activeRequestId = null;

  if (username) {
    deleteMessagesForSession(username, sessionId);
  }

  return {
    session: {
      id: session.id,
      name: session.name,
      engineName: session.engineName,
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
  const { sessionId } = req.params;
  const limit = Math.min(Math.max(parseInt(req.query.limit || String(DEFAULT_HISTORY_PAGE_SIZE), 10) || DEFAULT_HISTORY_PAGE_SIZE, 1), MAX_HISTORY_PAGE_SIZE);
  const cursor = req.query.cursor || undefined;

  // Always use DB for history retrieval — in-memory AgentMessage objects
  // don't carry parts (reasoning, tools), so the frontend can't reconstruct
  // inlineBlocks from them. The DB path returns messages with full parts.
  if (username) {
    const { messages, hasMore } = getMessagesWithParts(username, sessionId, limit);

    // Enrich user messages that have images: resolve IDs → base64 data URLs.
    // The extension CSP blocks http://localhost image loads, so we inline them.
    for (const msg of messages) {
      if (msg.role !== 'user' || !msg.metadata) continue;
      try {
        const meta = typeof msg.metadata === 'string' ? JSON.parse(msg.metadata) : msg.metadata;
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
        (msg as any).images = enriched.filter((i: any) => i.url);
      } catch { /* skip */ }
    }

    // Enrich tool parts that have screenshotId: resolve to base64 data URL
    for (const msg of messages) {
      if (msg.role !== 'assistant' || !msg.parts) continue;
      for (const part of msg.parts) {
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
  }

  return { messages: [], hasMore: false };
};

// GET /agent/sessions/:sessionId/claude-info
export const claudeInfoRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;
  const session = agentState.sessions.get(sessionId);

  if (!session) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  let tools: string[] = [];
  if (session.opencodeState?.client) {
    try {
      const result = await session.opencodeState.client.tool.ids();
      tools = ((result.data as string[]) || []).filter(toolId =>
        toolId.startsWith('mcp_chrome-browser_') || toolId.startsWith('chrome-browser_'),
      );
    } catch {}
  }

  return {
    sessionId,
    engineName: session.engineName,
    managementInfo: {
      model: session.model,
      provider: session.provider,
      tools,
    },
  };
};
