// routes/browser-extension/index.ts
// Registers all /agent/* routes for the browser extension sidepanel

import type { FastifyInstance } from 'fastify';
import { enginesRoute } from './engines.js';
import { actRoute, cancelRoute, messagesRoute } from './chat.js';
import { streamRoute } from './stream.js';
import {
  listProjectsRoute,
  createProjectRoute,
  validatePathRoute,
  defaultRootRoute,
  listProjectSessionsRoute,
  createProjectSessionRoute,
} from './projects.js';
import {
  listSessionsRoute,
  getSessionRoute,
  deleteSessionRoute,
  resetSessionRoute,
  historyRoute,
  claudeInfoRoute,
} from './sessions.js';
import { startAgentHeartbeat } from '../../services/browser-extension/agentSse.js';
import { requireAuth } from '../../auth/authMiddleware.js';
import { rl } from '../../middleware/rateLimit.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-ROUTES');

export const registerBrowserExtensionRoutes = (fastify: FastifyInstance): void => {
  log.info('Registering browser extension /agent/* routes');

  // Auth middleware for all /agent/* routes
  fastify.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/agent/')) return;
    await requireAuth(req, reply);
  });

  // --- Engines ---
  fastify.get('/agent/engines', { config: { rateLimit: rl('read') } }, enginesRoute);

  // --- Chat ---
  fastify.post('/agent/chat/:sessionId/act', { config: { rateLimit: rl('chat') } }, actRoute);
  fastify.delete('/agent/chat/:sessionId/cancel/:requestId', { config: { rateLimit: rl('write') } }, cancelRoute);
  fastify.get('/agent/chat/:projectId/messages', { config: { rateLimit: rl('read') } }, messagesRoute);

  // --- SSE Stream ---
  fastify.get('/agent/chat/:sessionId/stream', streamRoute);

  // --- Projects ---
  fastify.get('/agent/projects', { config: { rateLimit: rl('read') } }, listProjectsRoute);
  fastify.post('/agent/projects', { config: { rateLimit: rl('write') } }, createProjectRoute);
  fastify.post('/agent/projects/validate-path', { config: { rateLimit: rl('write') } }, validatePathRoute);
  fastify.post('/agent/projects/default-root', { config: { rateLimit: rl('write') } }, defaultRootRoute);
  fastify.get('/agent/projects/:projectId/sessions', { config: { rateLimit: rl('read') } }, listProjectSessionsRoute);
  fastify.post('/agent/projects/:projectId/sessions', { config: { rateLimit: rl('write') } }, createProjectSessionRoute);

  // --- Sessions ---
  fastify.get('/agent/sessions', { config: { rateLimit: rl('read') } }, listSessionsRoute);
  fastify.get('/agent/sessions/:sessionId', { config: { rateLimit: rl('read') } }, getSessionRoute);
  fastify.delete('/agent/sessions/:sessionId', { config: { rateLimit: rl('write') } }, deleteSessionRoute);
  fastify.post('/agent/sessions/:sessionId/reset', { config: { rateLimit: rl('write') } }, resetSessionRoute);
  fastify.get('/agent/sessions/:sessionId/history', { config: { rateLimit: rl('read') } }, historyRoute);
  fastify.get('/agent/sessions/:sessionId/claude-info', { config: { rateLimit: rl('read') } }, claudeInfoRoute);

  // Start heartbeat for agent SSE connections
  startAgentHeartbeat();

  log.info('Browser extension routes registered');
};
