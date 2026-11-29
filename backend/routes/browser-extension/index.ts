// routes/browser-extension/index.ts
// Registers all /agent/* routes for the browser extension sidepanel

import type { FastifyInstance } from 'fastify';
import { enginesRoute } from './engines.js';
import { actRoute, cancelRoute, messagesRoute } from './extensionChat.js';
import { streamRoute } from './extensionSseStream.js';
import {
  listProjectsRoute,
  createProjectRoute,
  validatePathRoute,
  defaultRootRoute,
  listProjectSessionsRoute,
  createProjectSessionRoute,
} from './extensionProjects.js';
import {
  listSessionsRoute,
  getSessionRoute,
  deleteSessionRoute,
  resetSessionRoute,
  historyRoute,
  claudeInfoRoute,
} from './extensionSessions.js';
import { startExtensionSessionRoute } from './extensionWarmup.js';
import { startExtensionHeartbeat } from '../../services/browser-extension/extensionSse.js';
import { validateLocalToken } from '../../auth/localTokenValidator.js';
import { rl } from '../../middleware/rateLimit.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EXT-ROUTES');

// Browser extension routes are local-only — they live in the same /agent/* tree
// regardless of the parent server (server-hosted.ts also calls this in unset/
// dev mode for back-compat). Auth uses validateLocalToken in all cases:
//   - local bundle: validates JWT issued by hosted /api/local-token/issue
//   - hosted dev:   validates the same JWT pushed by Electron via /api/internal/set-token
//
// We deliberately avoid importing requireAuth (better-auth) here to keep the
// local bundle free of Postgres / better-auth dependencies.
export const registerBrowserExtensionRoutes = (fastify: FastifyInstance): void => {
  log.info('Registering browser extension /agent/* routes');

  // validateLocalToken 401s unless the request carries the install token.
  fastify.addHook('onRequest', async (req, reply) => {
    if (!req.routeOptions.url?.startsWith('/agent/')) return; // matched route, not raw (percent-encoded) URL
    await validateLocalToken(req, reply);
  });

  // ── Warmup ──
  fastify.post('/agent/start-session', { config: { rateLimit: rl('read') } }, startExtensionSessionRoute);

  // ── Engines ──
  fastify.get('/agent/engines', { config: { rateLimit: rl('read') } }, enginesRoute);

  // ── Chat ──
  fastify.post('/agent/chat/:sessionId/act', { config: { rateLimit: rl('chat') } }, actRoute);
  fastify.delete('/agent/chat/:sessionId/cancel/:requestId', { config: { rateLimit: rl('write') } }, cancelRoute);
  fastify.get('/agent/chat/:projectId/messages', { config: { rateLimit: rl('read') } }, messagesRoute);

  // ── SSE Stream ──
  fastify.get('/agent/chat/:sessionId/stream', { config: { rateLimit: rl('read') } }, streamRoute);

  // ── Projects ──
  fastify.get('/agent/projects', { config: { rateLimit: rl('read') } }, listProjectsRoute);
  fastify.post('/agent/projects', { config: { rateLimit: rl('write') } }, createProjectRoute);
  fastify.post('/agent/projects/validate-path', { config: { rateLimit: rl('write') } }, validatePathRoute);
  fastify.post('/agent/projects/default-root', { config: { rateLimit: rl('write') } }, defaultRootRoute);
  fastify.get('/agent/projects/:projectId/sessions', { config: { rateLimit: rl('read') } }, listProjectSessionsRoute);
  fastify.post('/agent/projects/:projectId/sessions', { config: { rateLimit: rl('write') } }, createProjectSessionRoute);

  // ── Sessions ──
  fastify.get('/agent/sessions', { config: { rateLimit: rl('read') } }, listSessionsRoute);
  fastify.get('/agent/sessions/:sessionId', { config: { rateLimit: rl('read') } }, getSessionRoute);
  fastify.delete('/agent/sessions/:sessionId', { config: { rateLimit: rl('write') } }, deleteSessionRoute);
  fastify.post('/agent/sessions/:sessionId/reset', { config: { rateLimit: rl('write') } }, resetSessionRoute);
  fastify.get('/agent/sessions/:sessionId/history', { config: { rateLimit: rl('read') } }, historyRoute);
  fastify.get('/agent/sessions/:sessionId/claude-info', { config: { rateLimit: rl('read') } }, claudeInfoRoute);

  startExtensionHeartbeat();

  log.info('Browser extension routes registered');
};
