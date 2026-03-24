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
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-ROUTES');

export const registerBrowserExtensionRoutes = (fastify: FastifyInstance): void => {
  log.info('Registering browser extension /agent/* routes');

  // --- Engines ---
  fastify.get('/agent/engines', enginesRoute);

  // --- Chat ---
  fastify.post('/agent/chat/:sessionId/act', actRoute);
  fastify.delete('/agent/chat/:sessionId/cancel/:requestId', cancelRoute);
  fastify.get('/agent/chat/:projectId/messages', messagesRoute);

  // --- SSE Stream ---
  fastify.get('/agent/chat/:sessionId/stream', streamRoute);

  // --- Projects ---
  fastify.get('/agent/projects', listProjectsRoute);
  fastify.post('/agent/projects', createProjectRoute);
  fastify.post('/agent/projects/validate-path', validatePathRoute);
  fastify.post('/agent/projects/default-root', defaultRootRoute);
  fastify.get('/agent/projects/:projectId/sessions', listProjectSessionsRoute);
  fastify.post('/agent/projects/:projectId/sessions', createProjectSessionRoute);

  // --- Sessions ---
  fastify.get('/agent/sessions', listSessionsRoute);
  fastify.get('/agent/sessions/:sessionId', getSessionRoute);
  fastify.delete('/agent/sessions/:sessionId', deleteSessionRoute);
  fastify.post('/agent/sessions/:sessionId/reset', resetSessionRoute);
  fastify.get('/agent/sessions/:sessionId/history', historyRoute);
  fastify.get('/agent/sessions/:sessionId/claude-info', claudeInfoRoute);

  // Start heartbeat for agent SSE connections
  startAgentHeartbeat();

  log.info('Browser extension routes registered');
};
