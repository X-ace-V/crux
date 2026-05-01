// routes/internal.ts
// Internal endpoints consumed by the opencode plugin subprocess — NOT by the
// frontend or external clients. These are called from the same machine via
// localhost so we skip heavy auth and just verify the request is local.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { generateEmbedding } from '../services/ai/embeddings.js';
import { recallPersonalFacts } from '../services/ai/contextGate.js';
import { runWithUserDb } from '../services/storage/database.js';
import { setBootstrapToken, getBootstrapToken } from '../auth/localTokenValidator.js';
import { verifyLocalToken } from '../auth/jwtKeys.js';
import { HOSTED_URL } from '../config/hostedUrl.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('INTERNAL');

// Loopback-only guard. These routes should never be reachable from anywhere
// but 127.0.0.1 / ::1 regardless — the local backend binds only to loopback
// — but defense in depth is cheap. If a caller somehow arrives over a public
// interface we 403 instead of leaking the no-auth behavior.
const isLoopback = (req: FastifyRequest): boolean => {
  const ip = req.ip;
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
};

// POST /api/internal/set-token
// Body: { token: string }
// Called by the Electron main process (via the renderer after login completes)
// to push the hosted-issued JWT into the running backend so subsequent
// requests can use cachedBootstrapToken without a Bearer header on each call.
// The token is signature-verified here — malformed or forged tokens are
// rejected so a rogue localhost app can't hijack the session.
export const setTokenRoute = async (
  req: FastifyRequest<{ Body: { token?: string } }>,
  reply: FastifyReply,
) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const token = req.body?.token;
  if (typeof token === 'string' && token.length > 0) {
    const claims = verifyLocalToken(token);
    if (!claims) {
      return reply.code(401).send({ error: 'Invalid token signature' });
    }
    setBootstrapToken(token);
    log.info(`Bootstrap token set for user ${claims.slug}`);
    return { ok: true };
  }
  // Empty body / empty string → clear the cached token (sign-out flow)
  setBootstrapToken(null);
  return { ok: true, cleared: true };
};

// GET /api/internal/bridge-debug
// Loopback-only proxy to hosted's /api/channels/bridge/_debug. Reuses the
// already-installed bootstrap JWT so the caller doesn't have to obtain it
// out-of-band. One curl from the user's terminal answers the "is my Crux
// app's SSE listener actually registered on hosted?" question.
export const bridgeDebugRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const token = getBootstrapToken();
  if (!token) {
    return reply.code(409).send({ error: 'No bootstrap token cached — log in via the desktop app first' });
  }
  const url = `${HOSTED_URL.replace(/\/$/, '')}/api/channels/bridge/_debug`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.text();
    reply.code(res.status).type('application/json').send(body);
  } catch (err) {
    reply.code(502).send({ error: 'Failed to reach hosted', detail: (err as Error)?.message });
  }
};

// POST /api/internal/embed-query
// Accepts { text: string }, runs the local bge-small-en-v1.5 model, returns
// { vector: number[], model: string, dimensions: number }. Called by the
// search_past_chats plugin tool during hybrid search.
export const embedQueryRoute = async (
  req: FastifyRequest<{ Body: { text: string } }>,
  reply: FastifyReply,
) => {
  const text = req.body?.text;
  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    return reply.code(400).send({ error: 'Missing or empty "text" field' });
  }

  try {
    const result = await generateEmbedding(text.trim());
    if (!result) {
      return reply.code(503).send({ error: 'Embedding model unavailable' });
    }

    return {
      vector: Array.from(result.vector),
      model: result.model,
      dimensions: result.dimensions,
    };
  } catch (error) {
    log.error('embed-query failed:', error);
    return reply.code(500).send({ error: 'Embedding generation failed' });
  }
};

// POST /api/internal/recall-facts
// Accepts { username, query, limit? } and returns the top matching active
// user_facts for the given query (cosine search over fact embeddings, lower
// threshold than the auto-gate). Called by the `recall_about_user` plugin
// tool when the agent explicitly wants to fetch personal context.
export const recallFactsRoute = async (
  req: FastifyRequest<{ Body: { username?: string; query?: string; limit?: number } }>,
  reply: FastifyReply,
) => {
  const { username, query, limit } = req.body ?? {};
  if (!username || typeof username !== 'string') {
    return reply.code(400).send({ error: 'Missing "username" field' });
  }
  if (!query || typeof query !== 'string' || query.trim().length === 0) {
    return reply.code(400).send({ error: 'Missing or empty "query" field' });
  }

  try {
    const results = await runWithUserDb(username, async () => {
      return recallPersonalFacts(query.trim(), typeof limit === 'number' ? limit : undefined);
    });

    return {
      facts: results.map((r) => ({
        id: r.fact.id,
        category: r.fact.category,
        factKey: r.fact.factKey,
        value: r.fact.value,
        confidence: r.fact.confidence,
        sensitivity: r.fact.sensitivity,
        lastConfirmed: r.fact.lastConfirmed,
        score: r.score,
      })),
    };
  } catch (error) {
    log.error('recall-facts failed:', error);
    return reply.code(500).send({ error: 'Recall failed' });
  }
};
