// routes/events.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../state.js';
import { sendSystem, sendSSE } from '../services/sse.js';
import { getAdapter } from '../channels/channelRouter.js';
import { createLogger } from '../utils/logger.js';
import { acquireSSESlot, releaseSSESlot } from '../middleware/rateLimit.js';

const log = createLogger('SSE');

export const eventsRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const clientIp = req.ip;

  // Connection-based rate limiting: max 5 concurrent SSE streams per IP
  if (!acquireSSESlot(clientIp)) {
    log.warn(`SSE connection limit reached for IP ${clientIp}`);
    reply.code(429).send({ error: 'Too many SSE connections' });
    return;
  }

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

  // Send state snapshot so reconnecting clients are up-to-date
  const telegram = getAdapter('telegram');
  const discord = getAdapter('discord');
  const whatsapp = getAdapter('whatsapp');
  if (telegram) sendSSE('telegram_status', { status: telegram.isConnected() ? 'connected' : 'disconnected' });
  if (discord) sendSSE('discord_status', { status: discord.isConnected() ? 'connected' : 'disconnected' });
  if (whatsapp) sendSSE('whatsapp_status', { status: whatsapp.isConnected() ? 'connected' : 'disconnected' });

  req.raw.on('close', () => {
    globalState.sseClients.delete(raw);
    releaseSSESlot(clientIp);
    log.info(`Client disconnected (${globalState.sseClients.size} active)`);
  });
};
