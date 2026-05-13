// routes/channels/bridge.ts
// Wire between hosted bot adapters and the user's local Crux app.
//
//   GET  /api/channels/bridge/subscribe — long-poll SSE. The local app opens
//        this on startup with its bearer JWT; hosted streams every channel
//        message destined for that user as a single event each.
//
//   POST /api/channels/bridge/reply — local app posts the reply (text /
//        typing indicator / menu / file) and hosted dispatches via the real
//        bot adapter currently connected to Discord/Telegram/WhatsApp.
//
// Authentication on both routes: the hosted JWT issued by /api/local-token/issue.
// Same primitive as routes/mcp/drain.ts — local backends never carry the
// better-auth session cookie.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import {
  drainChannelMessages,
  subscribeChannelDeliveries,
  evictSubscribersForUser,
  getSubscriberRegistry,
  type BridgedChannelMessage,
} from '../../services/channels/bridgeQueue.js';
import { getAdapter } from '../../channels/channelRouter.js';
import { getLinkedDiscordByCruxUser } from '../../services/storage/channelLinks.js';
import { getLinkedTelegramByCruxUser } from '../../services/storage/channelLinks.js';
import { getUsersForCruxUser } from '../../channels/pairingStore.js';
import { rl } from '../../middleware/rateLimit.js';
import { createLogger } from '../../utils/logger.js';
import type { ChannelType, MenuItem } from '../../types/channel.js';

const log = createLogger('CHAN-BRIDGE');

const HEARTBEAT_INTERVAL_MS = 25_000;

const writeSse = (reply: FastifyReply, event: string, data: unknown): void => {
  reply.raw.write(`event: ${event}\n`);
  reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
};

const readBearer = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

const subscribeRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const token = readBearer(req);
  if (!token) {
    reply.code(401).send({ error: 'Bearer token required' });
    return;
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    reply.code(401).send({ error: 'Invalid or expired token' });
    return;
  }
  const { userId } = claims;

  // Latest-wins multi-device policy: a brand-new subscription evicts any prior
  // listener for the same user. The previous device's SSE stream goes idle
  // (no further messages); next message routes here. Keeps two desktops from
  // both replying to the same DM.
  evictSubscribersForUser(userId);

  reply.hijack();

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  // Flush any deliveries that piled up during a brief disconnect.
  for (const delivery of drainChannelMessages(userId)) {
    writeSse(reply, 'channel_message', delivery);
  }
  writeSse(reply, 'ready', { ts: Date.now() });

  const unsubscribe = subscribeChannelDeliveries(userId, (delivery: BridgedChannelMessage) => {
    try {
      writeSse(reply, 'channel_message', delivery);
    } catch (err) {
      log.warn(`channel_message write failed for ${claims.slug}: ${(err as Error)?.message}`);
    }
  });

  const heartbeat = setInterval(() => {
    try { reply.raw.write(': hb\n\n'); } catch { /* socket closed */ }
  }, HEARTBEAT_INTERVAL_MS);

  const teardown = () => {
    clearInterval(heartbeat);
    unsubscribe();
    log.debug(`channel bridge stream closed for ${claims.slug}`);
  };
  req.raw.on('close', teardown);
  req.raw.on('error', teardown);

  log.info(`channel bridge stream open for ${claims.slug} (userId=${claims.userId})`);
};

// ── Reply payloads ──
//
// Local sends a discriminated union — one per ChannelAdapter method we relay.
// Keeping the wire format small and explicit so the local-side RemoteAdapter
// stays a thin POST per call and we can extend safely.

type ReplyBody =
  | { kind: 'text';   channelType: ChannelType; channelUserId: string; text: string; trackMessageId?: boolean }
  | { kind: 'edit';   channelType: ChannelType; channelUserId: string; messageId: string; text: string }
  | { kind: 'typing'; channelType: ChannelType; channelUserId: string }
  | { kind: 'menu';   channelType: ChannelType; channelUserId: string; title: string; body: string; buttonText: string; items: MenuItem[] }
  | { kind: 'file';   channelType: ChannelType; channelUserId: string; bufferBase64: string; mimetype: string; filename: string; caption?: string };

// Pre-validates that the channelUserId in the body actually belongs to the
// requesting Crux user. Without this an authenticated local backend could
// post replies on behalf of someone else's linked Discord/TG/WA account.
const ownsChannelUser = async (
  cruxUserId: string,
  channelType: ChannelType,
  channelUserId: string,
): Promise<boolean> => {
  // Fast path: hit the per-user pairings (Postgres-backed channelLink on hosted)
  // and check if the requesting Crux user owns this (channelType, channelUserId).
  const owned = await getUsersForCruxUser(cruxUserId);
  if (owned.some((u) => u.channelType === channelType && u.channelUserId === channelUserId)) {
    return true;
  }
  // Belt-and-suspenders for the link-lookup-by-channel direction. Helps catch
  // cases where the pairing row hasn't been created yet (first DM in flight).
  if (channelType === 'discord') {
    const link = await getLinkedDiscordByCruxUser(cruxUserId);
    if (link?.discordUserId === channelUserId) return true;
  }
  if (channelType === 'telegram') {
    const link = await getLinkedTelegramByCruxUser(cruxUserId);
    if (link?.telegramUserId === channelUserId) return true;
  }
  return false;
};

const replyRoute = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const token = readBearer(req);
  if (!token) {
    reply.code(401).send({ error: 'Bearer token required' });
    return;
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    log.warn('bridge reply: token verification failed');
    reply.code(401).send({ error: 'Invalid or expired token' });
    return;
  }

  const body = req.body as ReplyBody | undefined;
  if (!body || typeof body !== 'object' || typeof body.kind !== 'string') {
    log.warn(`bridge reply from ${claims.slug}: invalid body`);
    reply.code(400).send({ error: 'invalid reply payload' });
    return;
  }
  const { channelType, channelUserId } = body;
  if (!channelType || !channelUserId) {
    log.warn(`bridge reply from ${claims.slug}: missing channelType/channelUserId`);
    reply.code(400).send({ error: 'channelType and channelUserId required' });
    return;
  }
  log.info(`bridge reply from ${claims.slug}: kind=${body.kind} → ${channelType}:${channelUserId}`);

  const owns = await ownsChannelUser(claims.userId, channelType, channelUserId);
  if (!owns) {
    log.warn(`bridge reply rejected: ${claims.slug} does not own ${channelType}:${channelUserId}`);
    reply.code(403).send({ error: 'not owner of channel user' });
    return;
  }

  // The reply has to go through the SAME adapter (= same bot/phone) that
  // received the inbound — i.e. the user's own adapter, keyed by their
  // cruxUserId. Local sends replies tied to its own user, so claims.userId
  // is the correct owner here.
  const adapter = getAdapter(claims.userId, channelType);
  if (!adapter) {
    log.error(`bridge reply: no hosted adapter for ${channelType} owner=${claims.userId} — bot likely disconnected`);
    reply.code(503).send({ error: `no adapter registered for ${channelType}` });
    return;
  }

  try {
    switch (body.kind) {
      case 'text': {
        if (body.trackMessageId && adapter.sendAndTrackMessage) {
          const messageId = await adapter.sendAndTrackMessage(channelUserId, body.text);
          reply.send({ ok: true, messageId });
          return;
        }
        await adapter.sendTextMessage(channelUserId, body.text);
        reply.send({ ok: true });
        return;
      }
      case 'edit': {
        if (!adapter.editMessage) {
          reply.code(501).send({ error: `${channelType} does not support editMessage` });
          return;
        }
        await adapter.editMessage(channelUserId, body.messageId, body.text);
        reply.send({ ok: true });
        return;
      }
      case 'typing': {
        await adapter.sendTypingIndicator(channelUserId);
        reply.send({ ok: true });
        return;
      }
      case 'menu': {
        await adapter.sendMenu(channelUserId, body.title, body.body, body.buttonText, body.items);
        reply.send({ ok: true });
        return;
      }
      case 'file': {
        const buffer = Buffer.from(body.bufferBase64, 'base64');
        await adapter.sendFile(channelUserId, buffer, body.mimetype, body.filename, body.caption);
        reply.send({ ok: true });
        return;
      }
      default: {
        reply.code(400).send({ error: 'unknown reply kind' });
        return;
      }
    }
  } catch (err) {
    log.error(`bridge reply dispatch failed for ${channelType}:${channelUserId} kind=${body.kind}: ${(err as Error)?.message}`);
    reply.code(502).send({ error: 'adapter dispatch failed' });
  }
};


// One-shot view of the bridge state for the calling user. Returns whether
// THIS user's cruxUserId currently has a registered SSE listener on hosted —
// the single fact needed to disentangle "app says offline but app is on".
// Same JWT auth as subscribe/reply.
const debugRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const token = readBearer(req);
  if (!token) {
    reply.code(401).send({ error: 'Bearer token required' });
    return;
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    reply.code(401).send({ error: 'Invalid or expired token' });
    return;
  }
  const registry = getSubscriberRegistry();
  const mine = registry.subscribers.find((s) => s.cruxUserId === claims.userId);
  reply.send({
    userId: claims.userId,
    slug: claims.slug,
    selfSubscribed: !!mine,
    selfListenerCount: mine?.listenerCount ?? 0,
    totalSubscribers: registry.subscribers.length,
    subscribers: registry.subscribers,
    queues: registry.queues,
  });
};

export const registerChannelBridgeRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/api/channels/bridge/subscribe', { config: { rateLimit: false } }, subscribeRoute);
  fastify.post('/api/channels/bridge/reply', { config: { rateLimit: rl('write') } }, replyRoute);
  fastify.get('/api/channels/bridge/_debug', { config: { rateLimit: rl('read') } }, debugRoute);
};
