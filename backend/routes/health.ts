// routes/health.ts
// Liveness probe hit by Electron's backend-spawner (waiting to show the window) and by
// the Chrome extension's port discovery, which looks for `app: 'crux'`.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { APP_VERSION } from '../config/env.js';

export const healthRoute = (_req: FastifyRequest, reply: FastifyReply): void => {
  reply.send({
    ok: true,
    app: 'crux',
    version: APP_VERSION,
  });
};
