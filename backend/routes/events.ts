// routes/events.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../state.js';
import { sendSystem } from '../services/sse.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SSE');

export const eventsRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  // CRITICAL: Tell Fastify we're handling the response ourselves
  reply.hijack();

  const { raw } = reply;

  const origin = req.headers.origin || process.env.CORS_ORIGIN || 'http://localhost:5173';
  raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
  });

  // Add to the set of active SSE clients (supports multiple browser windows)
  globalState.sseClients.add(raw);
  log.info(`Client connected (${globalState.sseClients.size} active)`);
  sendSystem('Backend Connected');

  req.raw.on('close', () => {
    globalState.sseClients.delete(raw);
    log.info(`Client disconnected (${globalState.sseClients.size} active)`);
  });
};
