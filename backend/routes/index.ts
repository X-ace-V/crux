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
  disconnectRoute,
  getStatusRoute,
} from './oauth.js';
import {
  getAvailableMCPsRoute,
  getAllMCPsRoute,
  getMCPStatusRoute,
  connectMCPRoute,
  disconnectMCPRoute,
} from './mcp.js';
import {
  getBrowserStatusRoute,
  getBrowserTabsRoute,
  connectBrowserRoute,
  disconnectBrowserRoute,
  navigateBrowserRoute,
  screenshotBrowserRoute,
  browserCommandRoute,
} from './browser.js';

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

  // --- Connector Status Routes (legacy) ---
  fastify.get('/api/connectors', getConnectorsRoute);
  fastify.post('/api/connectors/:service/disconnect', disconnectRoute);
  fastify.get('/api/connectors/:service/status', getStatusRoute);

  // --- MCP Routes ---
  // OpenCode handles OAuth for all MCPs using configured credentials
  fastify.get('/api/mcp/available', getAvailableMCPsRoute);   // Connected MCPs only
  fastify.get('/api/mcp/all', getAllMCPsRoute);               // All MCPs with status
  fastify.get('/api/mcp/status', getMCPStatusRoute);          // OpenCode MCP status
  fastify.post('/api/mcp/:id/connect', connectMCPRoute);      // Connect MCP (triggers OAuth if needed)
  fastify.post('/api/mcp/:id/disconnect', disconnectMCPRoute); // Disconnect MCP

  // --- Browser Control Routes ---
  fastify.get('/api/browser/status', getBrowserStatusRoute);
  fastify.get('/api/browser/tabs', getBrowserTabsRoute);
  fastify.post('/api/browser/connect', connectBrowserRoute);
  fastify.post('/api/browser/disconnect', disconnectBrowserRoute);
  fastify.post('/api/browser/navigate', navigateBrowserRoute);
  fastify.post('/api/browser/screenshot', screenshotBrowserRoute);
  fastify.post('/api/browser/command', browserCommandRoute);
};
