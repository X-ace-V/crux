// routes/admin/index.ts
// Registers all /admin/* routes. All routes are gated by requireAdmin (Bearer token check).
// These routes are NOT under /api/* on purpose — they bypass the user-auth middleware
// (which is for app users via better-auth), and use the admin API key instead.

import type { FastifyInstance } from 'fastify';
import { requireAdmin } from './adminAuth.js';
import { registerAdminLoginRoutes } from './login.js';
import { overviewRoute } from './overview.js';
import { listErrorsRoute, getErrorDetailRoute, resolveErrorRoute } from './errors.js';
import { userStatsRoute, topUsersRoute, userActivityRoute } from './users.js';
import { activityRoute } from './activity.js';
import { performanceRoute } from './performance.js';
import { costRoute } from './cost.js';

// Shared options for every admin route. preHandler enforces the admin Bearer token,
// rateLimit:false because the local-only key holder polls and doesn't need throttling.
const adminOpts = {
  preHandler: requireAdmin,
  config: { rateLimit: false as const },
};

export const registerAdminRoutes = (fastify: FastifyInstance): void => {
  // Login + session check (login itself is unauthenticated; /admin/me uses requireAdmin internally)
  registerAdminLoginRoutes(fastify);

  // Overview — at-a-glance numbers for the dashboard home
  fastify.get('/admin/overview', adminOpts, overviewRoute);

  // Errors — deduped error tracker
  fastify.get<{ Querystring: { status?: 'open' | 'resolved' | 'all'; limit?: string } }>(
    '/admin/errors', adminOpts, listErrorsRoute,
  );
  fastify.get<{ Params: { fingerprint: string } }>(
    '/admin/errors/:fingerprint', adminOpts, getErrorDetailRoute,
  );
  fastify.post<{ Params: { fingerprint: string } }>(
    '/admin/errors/:fingerprint/resolve', adminOpts, resolveErrorRoute,
  );

  // Users — DAU/MAU + per-user activity timelines
  fastify.get('/admin/users/stats', adminOpts, userStatsRoute);
  fastify.get<{ Querystring: { limit?: string; days?: string } }>(
    '/admin/users', adminOpts, topUsersRoute,
  );
  fastify.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/admin/users/:id/activity', adminOpts, userActivityRoute,
  );

  // Activity — filterable event firehose
  fastify.get<{
    Querystring: {
      type?: string;
      level?: 'info' | 'warn' | 'error';
      user_id?: string;
      since?: string;
      limit?: string;
    };
  }>('/admin/activity', adminOpts, activityRoute);

  // Performance — endpoint latency stats
  fastify.get<{ Querystring: { hours?: string } }>(
    '/admin/performance', adminOpts, performanceRoute,
  );

  // Cost — spending trends, by model, by user
  fastify.get<{ Querystring: { days?: string } }>(
    '/admin/cost', adminOpts, costRoute,
  );
};
