// routes/browser-extension/extensionWarmup.ts
// POST /agent/start-session — Extension sidepanel calls this on mount (after auth).
// Mirrors the desktop /api/start-session pattern: fire the OpenCode + MCP
// warmup for the user's most-recent session in the background so the first
// chat message lands on an already-warm server.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { warmMostRecentSessionForUser } from '../../services/browser-extension/extensionSessionManager.js';

export const startExtensionSessionRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const userId = (req as any).authUser?.id ?? null;
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  // Fire-and-forget — we return immediately while OpenCode spawns in the background.
  warmMostRecentSessionForUser(username, userId).catch(() => {});
  return { ok: true };
};
