// routes/liveAssistSessions.ts
// REST endpoints backing the search modal:
//
//   GET    /api/live-assist/sessions            → list (id, title, counts, lastActivity)
//   GET    /api/live-assist/sessions/:id        → full message history for resume
//   DELETE /api/live-assist/sessions/:id        → hard delete (cascades to messages)
//
// All scoped to the authenticated user. The session row's user_id check
// inside sessionStore.ts means a leaked session id can't be read or deleted
// by anyone else.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  listLiveSessions,
  loadSessionMessages,
  deleteLiveSession,
} from '../services/liveAssist/sessionStore.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LIVE-SESSIONS');

export const listLiveSessionsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const sessions = listLiveSessions(userId);
  return reply.send({ sessions });
};

export const getLiveSessionRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { id } = req.params;
  const messages = loadSessionMessages(id, userId);
  if (messages.length === 0) {
    // Either the session doesn't exist OR it exists but is empty / not ours.
    // Return 404 either way so callers don't have to distinguish.
    return reply.code(404).send({ error: 'Session not found' });
  }
  return reply.send({ id, messages });
};

export const deleteLiveSessionRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { id } = req.params;
  const ok = deleteLiveSession(id, userId);
  if (!ok) return reply.code(404).send({ error: 'Session not found' });
  log.info(`deleted live session ${id} (user=${userId})`);
  return reply.send({ ok: true });
};
