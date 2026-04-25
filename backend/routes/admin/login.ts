// routes/admin/login.ts
// POST /admin/login — body { password }. Verifies against the bcrypt hash in
// the analytics DB and returns a JWT on success. Rate-limited tighter than the
// global limit because this is the one path an attacker can brute-force.
//
// GET /admin/me — verifies the bearer JWT (via the requireAdmin preHandler) and
// returns 200 OK. Used by the dashboard to check whether the stored token is
// still valid on page load.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import bcrypt from 'bcryptjs';
import { getAdminPasswordHash } from '../../services/analytics/adminStore.js';
import { signAdminToken } from '../../auth/adminToken.js';
import { requireAdmin } from './adminAuth.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ADMIN-AUTH');

const LOGIN_RATE_LIMIT = {
  max: 5,
  timeWindow: '15 minutes' as const,
};

const loginRoute = async (
  req: FastifyRequest<{ Body: { password?: unknown } }>,
  reply: FastifyReply,
) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    return reply.code(400).send({ error: 'Password required' });
  }

  const storedHash = await getAdminPasswordHash();
  if (!storedHash) {
    log.warn('Admin login attempted but no admin password is set — run `npm run admin:set-password`');
    return reply.code(401).send({ error: 'Unauthorized' });
  }

  const ok = await bcrypt.compare(password, storedHash);
  if (!ok) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }

  const token = signAdminToken();
  return { token };
};

export const registerAdminLoginRoutes = (fastify: FastifyInstance): void => {
  fastify.post<{ Body: { password?: unknown } }>(
    '/admin/login',
    { config: { rateLimit: LOGIN_RATE_LIMIT } },
    loginRoute,
  );

  fastify.get(
    '/admin/me',
    { preHandler: requireAdmin, config: { rateLimit: false } },
    async () => ({ ok: true }),
  );
};
