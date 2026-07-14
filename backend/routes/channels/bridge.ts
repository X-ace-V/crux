// routes/channels/bridge.ts
// Wire between hosted bot adapters and the user's devices (desktop + cloud).
//
//   GET  /api/channels/bridge/subscribe — long-poll SSE. A device opens this
//        on startup with its bearer JWT; hosted streams every channel
//        message routed to that device as a single event each. The device
//        kind (desktop|cloud) comes from the JWT's `device` claim, so both
//        kinds can be subscribed at once — that coexistence is the failover.
//
//   POST /api/channels/bridge/reply — device posts the reply (text / typing
//        indicator / menu / file) and hosted dispatches via the real bot
//        adapter currently connected to Discord/Telegram/WhatsApp.
//
//   POST /api/channels/bridge/ack — claim ownership of a delivery before
//        processing it. { owner: false } → the message was re-routed while
//        in flight; the device must drop it. This is what makes failover
//        exactly-once even when a zombie socket received the event too.
//
//   POST /api/channels/bridge/offline — best-effort goodbye beacon. The
//        desktop fires this during graceful shutdown so failover to cloud is
//        instant instead of waiting for the socket to die (~heartbeat).
//
//   POST /api/channels/bridge/catalog — device pushes its project + session
//        lists so /projects and /sessions over a channel can render a merged
//        🖥/☁️ menu without a bridge round-trip.
//
// Authentication on all routes: the hosted JWT issued by /api/local-token/issue
// (desktop) or /api/cloud/pairing/claim (cloud). Same primitive as
// routes/mcp/drain.ts — devices never carry the better-auth session cookie.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifyLocalToken, type LocalTokenClaims } from '../../auth/jwtKeys.js';
import {
  drainChannelMessages,
  subscribeChannelDeliveries,
  evictSubscribersForUser,
  getSubscriberRegistry,
  registerDeviceEventSender,
  ackDelivery,
  getPresence,
  type BridgedChannelMessage,
} from '../../services/channels/bridgeQueue.js';
import { setDeviceCatalog, clearDeviceCatalog, getDeviceCatalog } from '../../services/channels/catalogRegistry.js';
import { getAdapter } from '../../channels/channelRouter.js';
import { getLinkedDiscordByCruxUser } from '../../services/storage/channelLinks.js';
import { getLinkedTelegramByCruxUser } from '../../services/storage/channelLinks.js';
import { getUsersForCruxUser } from '../../channels/pairingStore.js';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { createLogger } from '../../utils/logger.js';
import { logRejectedToken } from '../../auth/rejectedTokenLog.js';
import type { DeviceKind } from '../../config/deviceKind.js';
import type { ChannelType, MenuItem } from '../../types/channel.js';

const log = createLogger('CHAN-BRIDGE');

const HEARTBEAT_INTERVAL_MS = 25_000;
// Don't repeat the "desktop is back online" courtesy note more often than
// this per user — flappy networks reconnect the SSE stream every few seconds
// and the note must never become spam.
const BACK_ONLINE_NOTE_THROTTLE_MS = 10 * 60 * 1000;

const writeSse = (reply: FastifyReply, event: string, data: unknown): void => {
  reply.raw.write(`event: ${event}\n`);
  reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
};

// File attachments cross the SSE wire as base64. Without this,
// JSON.stringify flattens the Buffer into {type:'Buffer',data:[...]} (~4x
// the bytes) and JSON.parse on the device never revives it — every bridged
// image/voice/document then dies in the device pipeline. Wire shape kept in
// sync with bridgeConsumer's reviveFileAttachment.
const toWireDelivery = (delivery: BridgedChannelMessage): unknown => {
  const att = delivery.msg.fileAttachment;
  if (!att?.buffer) return delivery;
  return {
    ...delivery,
    msg: {
      ...delivery.msg,
      fileAttachment: {
        bufferBase64: att.buffer.toString('base64'),
        mimetype: att.mimetype,
        filename: att.filename,
      },
    },
  };
};

const readBearer = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

const authenticate = (req: FastifyRequest, reply: FastifyReply): LocalTokenClaims | null => {
  const token = readBearer(req);
  if (!token) {
    reply.code(401).send({ error: 'Bearer token required' });
    return null;
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    logRejectedToken('channels/bridge', token);
    reply.code(401).send({ error: 'Invalid or expired token' });
    return null;
  }
  return claims;
};

const deviceOf = (claims: LocalTokenClaims): DeviceKind => (claims.device === 'cloud' ? 'cloud' : 'desktop');

// ── "Desktop is back online" courtesy note ──
// Fired when a desktop subscriber connects while one of the user's channel
// conversations is pinned to cloud (i.e. cloud took over at some point). We
// never force-switch routing — we just make sure the user KNOWS the desktop
// option is back. Throttled hard; best-effort everywhere.
const lastBackOnlineNote = new Map<string, number>();

const maybeSendBackOnlineNote = async (cruxUserId: string): Promise<void> => {
  const last = lastBackOnlineNote.get(cruxUserId) ?? 0;
  if (Date.now() - last < BACK_ONLINE_NOTE_THROTTLE_MS) return;
  // Only meaningful when the cloud device is actually carrying conversations.
  if (!getPresence(cruxUserId).cloud) return;
  const linked = await getUsersForCruxUser(cruxUserId);
  const pinnedToCloud = linked.filter((u) => u.pinnedDevice === 'cloud' && u.status === 'approved');
  if (pinnedToCloud.length === 0) return;
  lastBackOnlineNote.set(cruxUserId, Date.now());
  for (const user of pinnedToCloud) {
    const adapter = getAdapter(cruxUserId, user.channelType);
    if (!adapter) continue;
    adapter.sendTextMessage(
      user.channelUserId,
      '🖥 Your desktop is back online. You\'re still talking to ☁️ Cloud. Send /agent desktop anytime to switch.',
    ).catch((err) => log.debug(`back-online note failed for ${user.channelType}:${user.channelUserId}: ${(err as Error)?.message}`));
  }
};

// ── Cloud config catch-up ──
// The desktop may have pushed new API keys while the cloud container was
// offline (or hosted redeployed). On every cloud connect, hand it the latest
// stored snapshot; the version check on the device makes redelivery harmless.
const sendStoredConfigSnapshot = async (cruxUserId: string, reply: FastifyReply): Promise<void> => {
  try {
    const row = await prisma.cloudDeviceConfig.findUnique({ where: { cruxUserId } });
    if (!row) return;
    writeSse(reply, 'config_sync', { ciphertext: row.ciphertext, version: Number(row.version) });
  } catch (err) {
    log.warn(`config catch-up failed for ${cruxUserId}: ${(err as Error)?.message}`);
  }
};

const subscribeRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const { userId } = claims;
  const kind = deviceOf(claims);
  const features = { ack: /\back\b/.test(String((req.query as any)?.features ?? '')) };

  // Latest-wins per (user, kind): a brand-new desktop subscription evicts the
  // prior desktop listener but leaves a cloud one untouched (and vice versa).
  // Two desktops still can't both reply to the same DM; a desktop + a cloud
  // device coexisting is exactly what failover needs.
  evictSubscribersForUser(userId, kind);

  reply.hijack();

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  // Flush any legacy-path deliveries that piled up during a brief disconnect.
  for (const delivery of drainChannelMessages(userId, kind)) {
    writeSse(reply, 'channel_message', toWireDelivery(delivery));
  }
  writeSse(reply, 'ready', { ts: Date.now(), device: kind });

  const unsubscribe = subscribeChannelDeliveries(userId, claims.slug, kind, features, (delivery: BridgedChannelMessage) => {
    try {
      writeSse(reply, 'channel_message', toWireDelivery(delivery));
    } catch (err) {
      log.warn(`channel_message write failed for ${claims.slug}/${kind}: ${(err as Error)?.message}`);
    }
  });
  const unregisterEvents = registerDeviceEventSender(userId, kind, (event, data) => {
    writeSse(reply, event, data);
  });

  // Cloud device: catch up on any config (API keys) pushed while it was away.
  if (kind === 'cloud') void sendStoredConfigSnapshot(userId, reply);
  // Desktop device: let conversations that moved to cloud know it's back.
  if (kind === 'desktop') void maybeSendBackOnlineNote(userId);

  const heartbeat = setInterval(() => {
    try { reply.raw.write(': hb\n\n'); } catch { /* socket closed */ }
  }, HEARTBEAT_INTERVAL_MS);

  const teardown = () => {
    clearInterval(heartbeat);
    unsubscribe();
    unregisterEvents();
    clearDeviceCatalog(userId, kind);
    log.debug(`channel bridge stream closed for ${claims.slug}/${kind}`);
  };
  req.raw.on('close', teardown);
  req.raw.on('error', teardown);

  log.info(`channel bridge stream open for ${claims.slug} (userId=${claims.userId} device=${kind} ack=${features.ack})`);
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
  const claims = authenticate(req, reply);
  if (!claims) return;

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
    log.error(`bridge reply: no hosted adapter for ${channelType} owner=${claims.userId} - bot likely disconnected`);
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

// ── Delivery ack ──
// The consumer claims ownership BEFORE processing. { owner: false } means the
// delivery was already re-routed (the device took too long — zombie socket,
// machine froze) and the consumer must drop the message unprocessed.
const ackRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const deliveryId = (req.body as { deliveryId?: unknown } | undefined)?.deliveryId;
  if (typeof deliveryId !== 'string' || !deliveryId) {
    reply.code(400).send({ error: 'deliveryId required' });
    return;
  }
  const result = ackDelivery(claims.userId, deviceOf(claims), deliveryId);
  if (!result.owner) {
    log.warn(`ack rejected for ${claims.slug}/${deviceOf(claims)} delivery=${deliveryId} (re-routed or unknown)`);
  }
  reply.send(result);
};

// ── Offline beacon ──
// Best-effort goodbye fired during graceful shutdown (app quit, container
// stop). Dropping the subscriber NOW means the next message fails over
// instantly instead of after the ack timeout. Crashes and power cuts never
// reach this — that's what the ack timeout is for.
const offlineRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const kind = deviceOf(claims);
  evictSubscribersForUser(claims.userId, kind);
  clearDeviceCatalog(claims.userId, kind);
  log.info(`offline beacon from ${claims.slug}/${kind} - subscriber dropped`);
  reply.send({ ok: true });
};

// ── Catalog push ──
// Cap the raw catalog body before storing. setDeviceCatalog sanitizes fields,
// but an unbounded/malformed body would still be accepted and buffered — reject
// non-object shapes and anything larger than a device catalog should ever be.
const MAX_CATALOG_BODY_BYTES = 64 * 1024;
const catalogRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    reply.code(400).send({ error: 'catalog body must be a JSON object' });
    return;
  }
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_CATALOG_BODY_BYTES) {
    reply.code(413).send({ error: 'catalog body too large' });
    return;
  }
  setDeviceCatalog(claims.userId, deviceOf(claims), body);
  reply.send({ ok: true });
};

// One-shot view of the bridge state for the calling user. Returns whether
// THIS user's cruxUserId currently has a registered SSE listener on hosted —
// the single fact needed to disentangle "app says offline but app is on".
// Same JWT auth as subscribe/reply.
const debugRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const claims = authenticate(req, reply);
  if (!claims) return;
  const registry = getSubscriberRegistry();
  const mine = registry.subscribers.find((s) => s.cruxUserId === claims.userId);
  // Never expose other users' registry rows — filter both arrays to the caller's
  // own cruxUserId. Queue keys are `${cruxUserId}:${kind}`.
  const myQueues = registry.queues.filter((q) => q.key.slice(0, q.key.lastIndexOf(':')) === claims.userId);
  reply.send({
    userId: claims.userId,
    slug: claims.slug,
    selfSubscribed: !!mine,
    selfKinds: mine?.kinds ?? [],
    selfListenerCount: mine?.listenerCount ?? 0,
    // Sync-secret fingerprint the cloud device reported with its catalog —
    // the desktop's /cloud/status uses it to promote a pending pairing
    // secret and to flag mismatches. null until the cloud pushes a catalog.
    cloudSyncKeyId: getDeviceCatalog(claims.userId, 'cloud')?.syncKeyId ?? null,
    totalSubscribers: registry.subscribers.length,
    subscribers: mine ? [mine] : [],
    queues: myQueues,
  });
};

// File replies carry base64 payloads (kind: 'file'). The pipeline allows up
// to 30 MB media (channelRouter MAX_VIDEO_SIZE) → ~40 MB base64 + JSON
// overhead. Fastify's default 1 MiB limit was 413-ing every real file.
const REPLY_BODY_LIMIT = 48 * 1024 * 1024;

export const registerChannelBridgeRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/api/channels/bridge/subscribe', { config: { rateLimit: false } }, subscribeRoute);
  fastify.post('/api/channels/bridge/reply', { config: { rateLimit: rl('write') }, bodyLimit: REPLY_BODY_LIMIT }, replyRoute);
  // Acks ride the message hot path — one per delivered DM — so they get the
  // no-limit treatment subscribe has, not the write budget.
  fastify.post('/api/channels/bridge/ack', { config: { rateLimit: false } }, ackRoute);
  fastify.post('/api/channels/bridge/offline', { config: { rateLimit: rl('write') } }, offlineRoute);
  fastify.post('/api/channels/bridge/catalog', { config: { rateLimit: rl('write') } }, catalogRoute);
  fastify.get('/api/channels/bridge/_debug', { config: { rateLimit: rl('read') } }, debugRoute);
};
