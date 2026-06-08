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

// ── Cloud → Desktop: deliver the assistant reply (or an error) back ──
interface RelayReplyBody {
  requestId: string;
  sessionId: string;
  status: 'done' | 'error';
  text?: string;
  error?: string;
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
  });
  log.info(`relay/reply ${claims.slug}: session=${body.sessionId} status=${body.status} → desktop (delivered=${delivered})`);
  reply.send({ delivered });
};

export const registerCloudRelayRoutes = (fastify: FastifyInstance): void => {
  fastify.post('/api/cloud/relay/chat', { config: { rateLimit: false } }, relayChatRoute);
  fastify.post('/api/cloud/relay/reply', { config: { rateLimit: false } }, relayReplyRoute);
};
