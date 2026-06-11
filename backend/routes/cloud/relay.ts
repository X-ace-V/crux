// routes/cloud/relay.ts
// Desktop ↔ Cloud chat relay over the hosted broker.
//
// When a desktop chat session is pinned to runtime='cloud', the desktop sends
// the prompt here instead of running OpenCode locally; hosted forwards it to the
// user's cloud device, the cloud runs it and relays the assistant reply back to
// the desktop. Both hops reuse the bridge's per-device SSE delivery
// (sendDeviceEvent) — no new socket, no channel/bot involved.
//
// Hosted-side routes (registered in routes/hosted.ts):
//   POST /api/cloud/relay/chat   — desktop → hosted; pushed to cloud  as 'remote_chat'
//   POST /api/cloud/relay/reply  — cloud   → hosted; pushed to desktop as 'remote_chat_reply'
//
// Auth: same Bearer local-token as the channels bridge. The JWT's userId scopes
// delivery to that user's own devices — a desktop can only reach its own cloud.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import type { LocalTokenClaims } from '../../auth/jwtKeys.js';
import { sendDeviceEvent, getPresence } from '../../services/channels/bridgeQueue.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('CLOUD-RELAY');

const readBearer = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

const authenticate = (req: FastifyRequest, reply: FastifyReply): LocalTokenClaims | null => {
  const token = readBearer(req);
  if (!token) { reply.code(401).send({ error: 'Bearer token required' }); return null; }
  const claims = verifyLocalToken(token);
  if (!claims) { reply.code(401).send({ error: 'Invalid or expired token' }); return null; }
  return claims;
};

// ── Desktop → Cloud: deliver a chat prompt to the user's cloud device ──
interface RelayChatBody {
  requestId: string;
  sessionId: string;
  message: string;
  model: string;
  provider: string;
  images?: Array<{ id: string; name?: string }>;
}

const relayChatRoute = (req: FastifyRequest<{ Body: RelayChatBody }>, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const body = req.body;
  if (!body?.sessionId || !body?.requestId || (!body.message && !(body.images?.length))) {
    reply.code(400).send({ error: 'requestId, sessionId and message required' });
    return;
  }
  if (!getPresence(claims.userId).cloud) {
    reply.send({ delivered: false, reason: 'cloud-offline' });
    return;
  }
  const delivered = sendDeviceEvent(claims.userId, 'cloud', 'remote_chat', {
    requestId: body.requestId,
    sessionId: body.sessionId,
    username: claims.slug,
    message: body.message,
    model: body.model,
    provider: body.provider,
    images: body.images ?? [],
  });
  log.info(`relay/chat ${claims.slug}: session=${body.sessionId} → cloud (delivered=${delivered})`);
  reply.send({ delivered });
};

// ── Cloud → Desktop: live event forwarding ──
// The cloud relays its full SSE event stream for an in-flight remote chat so
// the desktop renders tool cards, reasoning, real streaming, file changes and
// image cards exactly like a local turn — instead of only the final text. Each
// event is pushed straight through as 'remote_chat_event'; the desktop re-emits
// it on its own SSE stream unchanged.
interface RelayEventBody {
  requestId: string;
  sessionId: string;
  eventType: string;
  data?: unknown;
  seq?: number;
}

const relayEventRoute = (req: FastifyRequest<{ Body: RelayEventBody }>, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const body = req.body;
  if (!body?.eventType || !body?.sessionId) {
    reply.code(400).send({ error: 'eventType and sessionId required' });
    return;
  }
  const delivered = sendDeviceEvent(claims.userId, 'desktop', 'remote_chat_event', {
    requestId: body.requestId,
    sessionId: body.sessionId,
    eventType: body.eventType,
    data: body.data ?? null,
    seq: body.seq,
  });
  reply.send({ delivered });
};

// ── Cloud → Desktop: deliver the assistant reply (or an error) back ──
interface RelayReplyBody {
  requestId: string;
  sessionId: string;
  status: 'done' | 'error';
  text?: string;
  error?: string;
  // Session title generated on the cloud device (first turn) — the desktop
  // mirrors it into its local session row so the sidebar/tab update.
  title?: string;
}

const relayReplyRoute = (req: FastifyRequest<{ Body: RelayReplyBody }>, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const body = req.body;
  if (!body?.sessionId || !body?.requestId) {
    reply.code(400).send({ error: 'requestId and sessionId required' });
    return;
  }
  const delivered = sendDeviceEvent(claims.userId, 'desktop', 'remote_chat_reply', {
    requestId: body.requestId,
    sessionId: body.sessionId,
    status: body.status === 'error' ? 'error' : 'done',
    text: body.text ?? '',
    error: body.error ?? '',
    ...(body.title ? { title: body.title } : {}),
  });
  log.info(`relay/reply ${claims.slug}: session=${body.sessionId} status=${body.status} → desktop (delivered=${delivered})`);
  reply.send({ delivered });
};

// ── Desktop → Cloud: generic correlated query (session list/detail/delete) ──
// Same trust model as relay/chat: the JWT's userId scopes delivery, and the
// cloud handler re-checks ownership against the slug we stamp here — the
// device never trusts a slug from the desktop's request body.
interface RelayQueryBody {
  requestId: string;
  kind: string;
  params?: unknown;
}

const relayQueryRoute = (req: FastifyRequest<{ Body: RelayQueryBody }>, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const body = req.body;
  if (!body?.requestId || !body?.kind) {
    reply.code(400).send({ error: 'requestId and kind required' });
    return;
  }
  if (!getPresence(claims.userId).cloud) {
    reply.send({ delivered: false, reason: 'cloud-offline' });
    return;
  }
  const delivered = sendDeviceEvent(claims.userId, 'cloud', 'remote_query', {
    requestId: body.requestId,
    username: claims.slug,
    kind: body.kind,
    params: body.params ?? {},
  });
  log.info(`relay/query ${claims.slug}: ${body.kind} → cloud (delivered=${delivered})`);
  reply.send({ delivered });
};

// ── Cloud → Desktop: the query result ──
interface RelayQueryReplyBody {
  requestId: string;
  ok?: boolean;
  result?: unknown;
}

const relayQueryReplyRoute = (req: FastifyRequest<{ Body: RelayQueryReplyBody }>, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const body = req.body;
  if (!body?.requestId) {
    reply.code(400).send({ error: 'requestId required' });
    return;
  }
  const delivered = sendDeviceEvent(claims.userId, 'desktop', 'remote_query_reply', {
    requestId: body.requestId,
    ok: !!body.ok,
    result: body.result ?? null,
  });
  reply.send({ delivered });
};

// Relay replies/events carry base64 file + image bytes (and file_change diffs),
// which blow past Fastify's 1 MB default. 32 MB covers generated images and the
// 5 MB file-read cap (base64-inflated) with headroom.
const RELAY_BODY_LIMIT = 32 * 1024 * 1024;

export const registerCloudRelayRoutes = (fastify: FastifyInstance): void => {
  fastify.post('/api/cloud/relay/chat', { config: { rateLimit: false }, bodyLimit: RELAY_BODY_LIMIT }, relayChatRoute);
  fastify.post('/api/cloud/relay/reply', { config: { rateLimit: false }, bodyLimit: RELAY_BODY_LIMIT }, relayReplyRoute);
  fastify.post('/api/cloud/relay/event', { config: { rateLimit: false }, bodyLimit: RELAY_BODY_LIMIT }, relayEventRoute);
  fastify.post('/api/cloud/relay/query', { config: { rateLimit: false }, bodyLimit: RELAY_BODY_LIMIT }, relayQueryRoute);
  fastify.post('/api/cloud/relay/query-reply', { config: { rateLimit: false }, bodyLimit: RELAY_BODY_LIMIT }, relayQueryReplyRoute);
};
