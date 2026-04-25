// routes/admin/adminAuth.ts
// JWT-bearer middleware for /admin/* routes. The dashboard logs in via
// /admin/login (password → JWT) and sends Authorization: Bearer <jwt> on
// every subsequent request. The admin password hash lives in the analytics
// DB (services/analytics/adminStore.ts), not in env.

import type { preHandlerAsyncHookHandler } from 'fastify';
import { verifyAdminToken } from '../../auth/adminToken.js';

export const requireAdmin: preHandlerAsyncHookHandler = async (req, reply) => {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1] || '';

  if (!token || !verifyAdminToken(token)) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }
};
