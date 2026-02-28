// routes/events.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../state.js';
import { sendSystem } from '../services/sse.js';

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

  globalState.sseResponse = raw;
  sendSystem('Backend Connected');

  req.raw.on('close', () => {
    console.log('[SSE] Client disconnected');
    // Only clear if this is the current connection
    if (globalState.sseResponse === raw) {
      globalState.sseResponse = null;
    }
  });
};
