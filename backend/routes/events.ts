// routes/events.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../state.js';
import { sendSystem, sendSSE, replayEventsAfter, getCurrentSeq } from '../services/sse.js';
import { getOwnedAdapter, LOCAL_OWNER } from '../channels/channelRouter.js';
import { createLogger } from '../utils/logger.js';
import { acquireSSESlot, releaseSSESlot } from '../middleware/rateLimit.js';
import { stopSession } from '../services/session/sessionManager.js';
import { getPrimaryCorsOrigin } from '../utils/corsOrigins.js';

const log = createLogger('SSE');

// Grace period before cleaning up sessions after all SSE clients disconnect.
// Extended to 2 minutes to match the frontend's retry window — allows seamless
// recovery from brief network outages without killing the running agent.
const SSE_DISCONNECT_GRACE_MS = 120_000; // 2 minutes
let disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;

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

  const origin = req.headers.origin || getPrimaryCorsOrigin();
  raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
  });

  // A new SSE client connected — cancel any pending cleanup grace timer
  if (disconnectGraceTimer) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
    log.info('SSE reconnect detected, cancelled session cleanup grace timer');
  }

  // Add to the set of active SSE clients (supports multiple browser windows)
  globalState.sseClients.add(raw);
  log.info(`Client connected (${globalState.sseClients.size} active)`);

  // ── Reconnect replay ──
  // Check for Last-Event-ID header (sent automatically by EventSource on reconnect)
  // or a lastSeq query param (sent by our manual reconnect logic).
  const lastEventId = req.headers['last-event-id'] as string | undefined;
  const queryLastSeq = (req.query as Record<string, string>)?.lastSeq;
  const lastSeq = parseInt(lastEventId || queryLastSeq || '0', 10) || 0;

  if (lastSeq > 0) {
    log.info(`Reconnecting client with lastSeq=${lastSeq}`);
    const replayed = replayEventsAfter(lastSeq, raw);
    if (replayed === -1) {
      // Buffer too old — tell the client to do a full refresh
      const seq = getCurrentSeq();
      try {
        raw.write(`id: ${seq}\nevent: replay_stale\ndata: ${JSON.stringify({ message: 'Buffer expired, full refresh needed' })}\n\n`);
      } catch { /* client may have disconnected already */ }
    } else if (replayed > 0) {
      log.info(`Replayed ${replayed} events to reconnecting client`);
    }
  } else {
    // Fresh connection — send welcome + status snapshot
    sendSystem('Backend Connected');
  }

  // Send state snapshot so reconnecting clients are up-to-date. This is the
  // LOCAL-side events route — single user per local installation, so we
  // resolve exactly the local-runtime adapter (registered under LOCAL_OWNER);
  // getAdapter's shared-bot fallback would leak the hosted deploy bot here.
  const telegram = getOwnedAdapter(LOCAL_OWNER, 'telegram');
  const discord = getOwnedAdapter(LOCAL_OWNER, 'discord');
  const whatsapp = getOwnedAdapter(LOCAL_OWNER, 'whatsapp');
  if (telegram) sendSSE('telegram_status', { status: telegram.isConnected() ? 'connected' : 'disconnected' });
  if (discord) sendSSE('discord_status', { status: discord.isConnected() ? 'connected' : 'disconnected' });
  if (whatsapp) sendSSE('whatsapp_status', { status: whatsapp.isConnected() ? 'connected' : 'disconnected' });

  req.raw.on('close', () => {
    globalState.sseClients.delete(raw);
    releaseSSESlot(clientIp);
    log.info(`Client disconnected (${globalState.sseClients.size} active)`);

    // Safety net: if ALL SSE clients have disconnected, start a grace period
    // to clean up orphaned sessions (handles cases where sendBeacon fails).
    if (globalState.sseClients.size === 0 && globalState.sessions.size > 0) {
      if (disconnectGraceTimer) clearTimeout(disconnectGraceTimer);
      disconnectGraceTimer = setTimeout(async () => {
        disconnectGraceTimer = null;
        // Re-check: if a client reconnected during the grace period, skip cleanup
        if (globalState.sseClients.size > 0) return;

        const sessionIds = Array.from(globalState.sessions.keys());
        if (sessionIds.length === 0) return;

        log.info(`No SSE clients for ${SSE_DISCONNECT_GRACE_MS / 1000}s - cleaning up ${sessionIds.length} orphaned session(s)`);
        for (const sessionId of sessionIds) {
          try {
            await stopSession(sessionId);
            log.info(`Cleaned up orphaned session: ${sessionId}`);
          } catch (err) {
            log.error(`Failed to clean up session ${sessionId}:`, err);
          }
        }
      }, SSE_DISCONNECT_GRACE_MS);
      log.info(`All SSE clients gone - starting ${SSE_DISCONNECT_GRACE_MS / 1000}s grace timer for session cleanup`);
    }
  });
};
