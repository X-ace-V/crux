// routes/index.ts
import type { FastifyInstance } from 'fastify';
import { eventsRoute } from './events.js';
import { initRoute } from './init.js';
import { chatRoute } from './chat.js';
import { chatSimpleRoute } from './chat-simple.js';
import {
  listSessionsRoute,
  createSessionRoute,
  getSessionRoute,
  updateSessionRoute,
  deleteSessionRoute,
  getMessagesRoute,
} from './sessions.js';
import { uploadImageRoute } from './upload.js';
import { resumeSessionRoute } from './resume.js';
import {
  getConnectorsRoute,
  getOAuthUrlRoute,
  oauthCallbackRoute,
  disconnectRoute,
  getStatusRoute,
} from './oauth.js';
import {
  getAvailableMCPsRoute,
  getMCPStatusRoute,
  connectMCPRoute,
  disconnectMCPRoute,
  authMCPRoute,
} from './mcp.js';

export const registerRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/api/events', eventsRoute);
  fastify.post('/api/init', initRoute);
  fastify.post('/api/chat', chatRoute);
  fastify.post('/api/chat-simple', chatSimpleRoute);

  // Session routes
  fastify.get('/api/sessions', listSessionsRoute);
  fastify.post('/api/sessions', createSessionRoute);
  fastify.get('/api/sessions/:id', getSessionRoute);
  fastify.patch('/api/sessions/:id', updateSessionRoute);
  fastify.delete('/api/sessions/:id', deleteSessionRoute);
  fastify.get('/api/sessions/:id/messages', getMessagesRoute);
  fastify.post('/api/sessions/:id/resume', resumeSessionRoute);
  fastify.post('/api/upload/image', uploadImageRoute);

  // --- Connectors & OAuth Routes ---
  fastify.get('/api/connectors', getConnectorsRoute);
  fastify.get('/api/oauth/:service/url', getOAuthUrlRoute);
  fastify.get('/api/oauth/callback', oauthCallbackRoute);
  fastify.post('/api/oauth/:service/disconnect', disconnectRoute);
  fastify.get('/api/oauth/:service/status', getStatusRoute);

  // --- MCP Routes ---
  fastify.get('/api/mcp/available', getAvailableMCPsRoute);
  fastify.get('/api/mcp/status', getMCPStatusRoute);
  fastify.post('/api/mcp/:id/connect', connectMCPRoute);
  fastify.post('/api/mcp/:id/disconnect', disconnectMCPRoute);
  fastify.post('/api/mcp/:id/auth', authMCPRoute);
};