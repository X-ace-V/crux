// routes/events.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { state } from '../state.js';
import { sendSystem } from '../services/sse.js';

export const eventsRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  // CRITICAL: Tell Fastify we're handling the response ourselves
  reply.hijack();
  
  const { raw } = reply;

  raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  state.sseResponse = raw;
  sendSystem('Backend Connected');

  req.raw.on('close', () => {
    console.log('[SSE] Client disconnected');
    // Only clear if this is the current connection
    if (state.sseResponse === raw) {
      state.sseResponse = null;
    }
  });
};