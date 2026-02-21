// routes/browser.ts
// HTTP API for browser-mcp to send commands to the extension

import type { FastifyInstance } from 'fastify';
import { sendBrowserCommand, isExtensionConnected, getExtensionInfo } from '../services/browserWs.js';

export function registerBrowserRoutes(fastify: FastifyInstance): void {
  // Check extension connection status
  fastify.get('/api/browser/status', async () => {
    return {
      connected: isExtensionConnected(),
      info: getExtensionInfo(),
    };
  });

  // Send command to extension
  fastify.post<{
    Body: {
      action: string;
      params?: Record<string, any>;
      timeout?: number;
    };
  }>('/api/browser/command', async (request, reply) => {
    const { action, params = {}, timeout = 30000 } = request.body;

    if (!action) {
      reply.status(400);
      return { success: false, error: 'Missing action parameter' };
    }

    try {
      const result = await sendBrowserCommand(action, params, timeout);
      return { success: true, data: result };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      reply.status(500);
      return { success: false, error: message };
    }
  });
}
