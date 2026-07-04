// routes/events.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../state.js';
import { sendSystem, sendSSE, replayEventsAfter, getCurrentSeq } from '../services/sse.js';
import { getOwnedAdapter, LOCAL_OWNER } from '../channels/channelRouter.js';
import { createLogger } from '../utils/logger.js';
import { acquireSSESlot, releaseSSESlot } from '../middleware/rateLimit.js';
import { stopSession } from '../services/session/sessionManager.js';
import { getPrimaryCorsOrigin, getCorsOrigins } from '../utils/corsOrigins.js';
import { isAllowedExtensionOrigin } from '../config.js';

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

  // Only reflect the Origin into ACAO if it passes the CORS allowlist (same
  // check the HTTP layer uses in server-hosted.ts). Never echo an arbitrary
  // origin alongside Allow-Credentials — that would defeat the allowlist.
  const requestOrigin = req.headers.origin;
  const originAllowed = requestOrigin
    ? (getCorsOrigins().includes(requestOrigin) || isAllowedExtensionOrigin(requestOrigin))
    : true;
  const responseHeaders: Record<string, string> = {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  };
  if (originAllowed) {
    // Absent Origin (same-origin EventSource) falls back to the primary origin.
    responseHeaders['Access-Control-Allow-Origin'] = requestOrigin || getPrimaryCorsOrigin();
    responseHeaders['Access-Control-Allow-Credentials'] = 'true';
  }
  raw.writeHead(200, responseHeaders);

  // A new SSE client connected — cancel any pending cleanup grace timer
  if (disconnectGraceTimer) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
    log.info('SSE reconnect detected, cancelled session cleanup grace timer');
  }

  // ── Per-user event scoping ──
  // globalState.sseClients is process-global and sendSSE() broadcasts every
  // event to every client, so on hosted multi-tenant a client would otherwise
  // receive (and, on reconnect, replay) other tenants' streams. Wrap this
  // client's write so it only ever emits events belonging to the authed user:
  // an event is owned by whoever owns its session (SSE payloads carry
  // sessionId), matched against the caller's slug/id — the same identity
  // convention used by the ownership checks in routes/sessions/*. This filter
  // covers both live broadcasts and buffer replay (replayEventsAfter also
  // writes through this client), so the shared eventBuffer is effectively
  // scoped per user without changing the global buffer.
  const clientSlug = (req as any).authUser?.slug as string | undefined;
  const clientId = (req as any).authUser?.id as string | undefined;

  const eventBelongsToClient = (payload: unknown): boolean => {
    // No resolved identity (should not happen post-auth) → don't filter.
    if (!clientSlug && !clientId) return true;
    if (typeof payload !== 'string') return true;
    const match = /\ndata: (.+)\n\n$/.exec(payload);
    if (!match) return true; // heartbeats / comment frames carry no data
    let data: any;
    try { data = JSON.parse(match[1]); } catch { return true; }
    if (!data || typeof data !== 'object') return true;
    const sid = data.sessionId;
    // Explicit owner stamp — put on events whose session is NOT in the live
    // map: cloud-relay re-emits and early-return errors (they carry the owning
    // user's cruxUserId, the same value we compare as clientId).
    const ownerId = data.ownerCruxUserId;
    if (typeof sid === 'string') {
      const owner = globalState.sessions.get(sid);
      if (owner) return owner.username === clientSlug || owner.userId === clientId;
      // Session not in the live map. This is EITHER (a) a cloud session or an
      // early-return error whose owner we can still identify via the explicit
      // stamp, OR (b) a torn-down local session whose events linger in the
      // shared 2-min replay buffer. For (a) attribute by the stamp; for (b),
      // which carries no stamp, we cannot attribute it to a user, so DROP —
      // broadcasting another tenant's buffered chat on reconnect is the leak
      // we're closing. Never fall through to the everyone path with a sessionId.
      if (typeof ownerId === 'string') return ownerId === clientId;
      return false;
    }
    // Sessionless but per-user (channel/status events, stamped errors) → owner only.
    if (typeof ownerId === 'string') return ownerId === clientId;
    // Truly global/system events (backend connected, logs, heartbeats) → everyone.
    return true;
  };

  const originalWrite = raw.write.bind(raw);
  (raw as any).write = (chunk: any, ...rest: any[]): boolean => {
    if (!eventBelongsToClient(chunk)) return true;
    return (originalWrite as any)(chunk, ...rest);
  };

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
