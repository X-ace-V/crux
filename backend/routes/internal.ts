// routes/internal.ts
// Internal endpoints consumed by the opencode plugin subprocess — NOT by the
// frontend or external clients. These are called from the same machine via
// localhost so we skip heavy auth and just verify the request is local.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { generateEmbedding } from '../services/ai/embeddings.js';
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
