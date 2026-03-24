// routes/browser-extension/sessions.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { agentState } from '../../services/browser-extension/agentState.js';
import { destroyAgentSession } from '../../services/browser-extension/agentSessionManager.js';

/**
 * GET /agent/sessions
 */
export const listSessionsRoute = async (_req: FastifyRequest, _reply: FastifyReply) => {
  const sessions = Array.from(agentState.sessions.values()).map(s => ({
    id: s.id,
    projectId: s.projectId,
    name: s.name,
    engineName: s.engineName,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  }));
  return { sessions };
};

/**
 * GET /agent/sessions/:sessionId
 */
export const getSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;
  const session = agentState.sessions.get(sessionId);

  if (!session) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  return {
    session: {
      id: session.id,
      projectId: session.projectId,
      name: session.name,
      engineName: session.engineName,
      model: session.model,
      provider: session.provider,
      messageCount: session.messages.length,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    },
  };
};

/**
 * DELETE /agent/sessions/:sessionId
 */
export const deleteSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;

  if (!agentState.sessions.has(sessionId)) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  await destroyAgentSession(sessionId);
  return { success: true };
};

/**
 * POST /agent/sessions/:sessionId/reset
 */
export const resetSessionRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;
  const session = agentState.sessions.get(sessionId);

  if (!session) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  const deletedCount = session.messages.length;
  session.messages = [];
  session.streamBuffer = '';
  session.activeRequestId = null;

  return {
    session: {
      id: session.id,
      name: session.name,
      engineName: session.engineName,
    },
    deletedMessages: deletedCount,
  };
};

/**
 * GET /agent/sessions/:sessionId/history
 */
export const historyRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string }; Querystring: { limit?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;
  const limit = parseInt(req.query.limit || '100', 10);
  const session = agentState.sessions.get(sessionId);

  if (!session) {
    return { messages: [] };
  }

  return { messages: session.messages.slice(-limit) };
};

/**
 * GET /agent/sessions/:sessionId/claude-info
 * Returns engine management info (model, version, tools, etc.)
 */
export const claudeInfoRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;
  const session = agentState.sessions.get(sessionId);

  if (!session) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  // Get tool list if available
  let tools: string[] = [];
  if (session.opencodeState?.client) {
    try {
      const result = await session.opencodeState.client.tool.ids();
      tools = ((result.data as string[]) || []).filter(t =>
        t.startsWith('mcp_chrome-browser_') || t.startsWith('chrome-browser_'),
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
