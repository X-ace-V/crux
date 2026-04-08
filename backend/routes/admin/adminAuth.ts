// routes/admin/adminAuth.ts
// Bearer-token middleware for /admin/* routes. Single shared API key, no sessions.
// The local-only analytics dashboard sends Authorization: Bearer ${ADMIN_API_KEY} on every request.

import type { preHandlerAsyncHookHandler } from 'fastify';
import { ADMIN_API_KEY } from '../../config/env.js';

/**
 * Constant-time comparison to prevent timing attacks on the admin key.
 */
const safeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
};

/**
 * Fastify preHandler that rejects any request without a valid admin Bearer token.
 * Typed as preHandlerAsyncHookHandler so it can be attached to routes with any
 * Querystring/Params shape without constraining the route generics.
 *
 * Use as: fastify.get('/admin/foo', { preHandler: requireAdmin }, handler)
 */
export const requireAdmin: preHandlerAsyncHookHandler = async (req, reply) => {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1] || '';

  if (!token || !safeEqual(token, ADMIN_API_KEY)) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }
};
