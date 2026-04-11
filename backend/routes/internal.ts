// routes/internal.ts
// Internal endpoints consumed by the opencode plugin subprocess — NOT by the
// frontend or external clients. These are called from the same machine via
// localhost so we skip heavy auth and just verify the request is local.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { generateEmbedding } from '../services/ai/embeddings.js';
import { recallPersonalFacts } from '../services/ai/contextGate.js';
import { runWithUserDb } from '../services/storage/database.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('INTERNAL');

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
