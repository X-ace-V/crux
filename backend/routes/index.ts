// routes/index.ts
// Back-compat entry for the monolithic server-hosted.ts. Registers both route
// groups based on CRUX_RUNTIME:
//   - unset (today's default in dev and existing prod) → both groups registered
//   - 'hosted'                                          → only hosted group
//   - 'local'                                           → only local group
//
// The Electron-bundled backend uses backend/server-local.ts which imports
// directly from './local.js' instead of going through this file — that way
// esbuild never sees the hosted imports at all and the forbidden-imports
// plugin stays happy.

import type { FastifyInstance } from 'fastify';
import { healthRoute } from './health.js';
import { registerLocalRoutes } from './local.js';
import { registerHostedRoutes } from './hosted.js';

const classifyRuntime = (): { includeLocal: boolean; includeHosted: boolean } => {
  const raw = process.env.CRUX_RUNTIME;
  if (raw === 'local')  return { includeLocal: true,  includeHosted: false };
  if (raw === 'hosted') return { includeLocal: false, includeHosted: true  };
  return { includeLocal: true, includeHosted: true };
};

export const registerRoutes = (fastify: FastifyInstance): void => {
  // /api/health registered in both runtimes — Electron's backend-spawner probes it
  // to know when the local child is ready; hosted uptime checks hit the same path.
  fastify.get('/api/health', { config: { rateLimit: false } }, healthRoute);

  const { includeLocal, includeHosted } = classifyRuntime();
  if (includeHosted) registerHostedRoutes(fastify);
  if (includeLocal)  registerLocalRoutes(fastify);
};
