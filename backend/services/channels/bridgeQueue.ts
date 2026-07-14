// services/channels/bridgeQueue.ts
// Per-user message queue + listener registry for the channels bridge.
//
// Channels run as a *split process* in production: bot adapters (Discord
// gateway, Telegram polling, WhatsApp Baileys) live on the hosted backend
// because they need 24/7 connections, but every user's data — files, API
// keys, opencode sessions, MCPs — lives on a device THEY own. Two device
// kinds can be subscribed at once:
//
//   'desktop' — the Electron-bundled backend on their PC (same as always).
//   'cloud'   — the self-hosted Docker container on their Linux VPS, kept
//               alive 24/7 so channels still work when the PC is off.
//
// Lifecycle of one inbound DM:
//   1. Hosted bot adapter receives a message from Discord/TG/WA.
//   2. Hosted resolves channelLink (Postgres) → cruxUserId + username + pin.
//   3. Hosted calls enqueueChannelMessage(cruxUserId, payload, {pinned}).
//   4. The routing order picks ONE device: pinned if online → desktop →
//      cloud. That device's SSE stream gets the event.
//   5. The device runs the existing channelRouter pipeline against its own
//      filesystem, posts the response back via /bridge/reply.
//   6. Hosted's bot adapter dispatches the reply via the gateway.
//
// Delivery acks (fast failover): subscribers that advertise the 'ack'
// feature must POST /bridge/ack with the deliveryId BEFORE processing and
// only proceed when the response says { owner: true }. If hosted doesn't
// see the ack within ACK_TIMEOUT_MS the target is presumed dead (crash,
// power cut, dropped network — cases where the SSE socket lingers without
// a FIN): the subscriber is evicted and the message re-routes to the other
// device if online. Hosted is the single arbiter of message ownership, so
// exactly one device ever processes a message even when both saw it.
//
// Subscribers WITHOUT the ack feature (already-shipped desktop builds) get
// the legacy fire-and-forget behavior: short TTL redelivery queue, no ack
// timer, no re-route. Nothing changes for them.
//
// Queue is in-memory only — fine because each delivery is sub-second when
// a subscriber is online, and the offline-policy is "tell the user their
// app is offline" rather than "queue indefinitely".

import type { ChannelMessage } from '../../types/channel.js';
import type { DeviceKind } from '../../config/deviceKind.js';
import { createLogger } from '../../utils/logger.js';
import crypto from 'crypto';

const log = createLogger('CHAN-BRIDGE-Q');

// ── Timing ──
const QUEUE_TTL_MS = 30 * 1000;
// How long a target device has to claim ownership of a delivery before we
// presume it dead and fail over. Acks are sent on receipt (before any AI
// processing), so this only needs to cover one HTTP round trip + slack.
const ACK_TIMEOUT_MS = 5 * 1000;

export interface BridgedChannelMessage {
  cruxUserId: string;
  username: string;       // Crux user slug - local uses this to scope DB / paths
  msg: ChannelMessage;
  enqueuedAt: number;
  // Present when the receiving subscriber supports acks. The consumer must
  // claim it via POST /bridge/ack before processing.
  deliveryId?: string;
  // Which device this delivery was addressed to — echoes back in the ack.
  targetDevice?: DeviceKind;
}

type Listener = (delivery: BridgedChannelMessage) => void;

export interface SubscriberFeatures {
  ack: boolean;
}

interface SubscriberEntry {
  listener: Listener;
  features: SubscriberFeatures;
  connectedAt: number;
  // Crux slug from the subscriber's JWT claims — kept for the stale-identity
  // fallback (see findSubscriberBySlug) and registry diagnostics.
  username: string;
}

interface PendingAck {
  cruxUserId: string;
  username: string;
  msg: ChannelMessage;
  target: DeviceKind;
  attempted: Set<DeviceKind>;
  timer: NodeJS.Timeout;
  onRerouted?: (from: DeviceKind, to: DeviceKind) => void;
  onUndeliverable?: (lastTarget: DeviceKind) => void;
}

export interface EnqueueOptions {
  // Sticky pin from channelLink.pinnedDevice — first routing preference.
  pinned?: DeviceKind | null;
  // Fired when an ack timeout forces the message onto the other device.
  // channelRouter uses this to update the pin + tell the user what happened.
  onRerouted?: (from: DeviceKind, to: DeviceKind) => void;
  // Fired when the ack timed out and no other device was online. Caller
  // sends the offline notice (the synchronous delivered:false path can't
  // cover this — the failure surfaces seconds after enqueue returned).
  onUndeliverable?: (lastTarget: DeviceKind) => void;
}

// userId → (kind → subscriber). One subscriber per (user, kind);
// a new connection of the same kind evicts the previous one (latest-wins
// per kind — two desktops still can't both reply, but a desktop and a
// cloud device coexist).
const listeners = new Map<string, Map<DeviceKind, SubscriberEntry>>();
// Legacy redelivery buffer, per `${userId}:${kind}` — only fed for non-ack
// subscribers (see header note).
const queues = new Map<string, BridgedChannelMessage[]>();
const pendingAcks = new Map<string, PendingAck>();

const queueKey = (cruxUserId: string, kind: DeviceKind): string => `${cruxUserId}:${kind}`;

const evictExpired = (key: string): void => {
  const q = queues.get(key);
  if (!q) return;
  const now = Date.now();
  const fresh = q.filter((d) => now - d.enqueuedAt < QUEUE_TTL_MS);
  if (fresh.length === 0) queues.delete(key);
  else queues.set(key, fresh);
};

// ── Presence ──

export const getPresence = (cruxUserId: string): { desktop: boolean; cloud: boolean } => {
  const kinds = listeners.get(cruxUserId);
  return {
    desktop: !!kinds?.has('desktop'),
    cloud: !!kinds?.has('cloud'),
  };
};

export const hasActiveSubscriber = (cruxUserId: string): boolean => {
  const kinds = listeners.get(cruxUserId);
  return !!(kinds && kinds.size > 0);
};

// Routing preference for one message. Pinned device first (the sticky
// conversation owner), then desktop (the historical default), then cloud.
const routingOrder = (pinned: DeviceKind | null | undefined): DeviceKind[] => {
  const base: DeviceKind[] = ['desktop', 'cloud'];
  if (!pinned) return base;
  return [pinned, ...base.filter((k) => k !== pinned)];
};

const pickTarget = (
  cruxUserId: string,
  pinned: DeviceKind | null | undefined,
  exclude?: Set<DeviceKind>,
): { kind: DeviceKind; entry: SubscriberEntry } | null => {
  const kinds = listeners.get(cruxUserId);
  if (!kinds) return null;
  for (const kind of routingOrder(pinned)) {
    if (exclude?.has(kind)) continue;
    const entry = kinds.get(kind);
    if (entry) return { kind, entry };
  }
  return null;
};

// ── Dispatch ──

const dispatchTo = (
  cruxUserId: string,
  kind: DeviceKind,
  entry: SubscriberEntry,
  delivery: BridgedChannelMessage,
  ack: Omit<PendingAck, 'timer' | 'target'> | null,
): void => {
  delivery.targetDevice = kind;
  if (ack && entry.features.ack) {
    const deliveryId = crypto.randomBytes(12).toString('hex');
    delivery.deliveryId = deliveryId;
    const timer = setTimeout(() => onAckTimeout(deliveryId), ACK_TIMEOUT_MS);
    // Don't let a pending ack timer hold the process open during shutdown.
    timer.unref?.();
    pendingAcks.set(deliveryId, { ...ack, target: kind, timer });
  } else {
    // Legacy fire-and-forget path: keep the short-TTL redelivery buffer so a
    // subscriber that reconnects within the window re-receives (its local
    // dedup absorbs the duplicate). Ack-capable deliveries skip this — the
    // pendingAck entry is their buffer, and a drained redelivery would fail
    // the ownership check anyway.
    delivery.deliveryId = undefined;
    const key = queueKey(cruxUserId, kind);
    const q = queues.get(key) ?? [];
    q.push(delivery);
    queues.set(key, q);
  }

  try {
    entry.listener(delivery);
  } catch (err) {
    log.error(`dispatch [${delivery.msg.channelType}:${delivery.msg.rawMessageId}] listener threw:`, err);
  }
};

const onAckTimeout = (deliveryId: string): void => {
  const pending = pendingAcks.get(deliveryId);
  if (!pending) return;
  pendingAcks.delete(deliveryId);

  const { cruxUserId, username, msg, target, attempted } = pending;
  const tag = `[${msg.channelType}:${msg.rawMessageId}]`;
  log.warn(`${tag} no ack from ${target} within ${ACK_TIMEOUT_MS}ms for ${username} - evicting subscriber and failing over`);

  // The target's SSE socket is presumed zombie (delivered but never claimed).
  // Evict so subsequent messages don't keep trying it; its consumer loop will
  // re-subscribe when it's actually alive.
  evictSubscribersForUser(cruxUserId, target);
  attempted.add(target);

  const next = pickTarget(cruxUserId, null, attempted);
  if (!next) {
    log.warn(`${tag} no fallback device online for ${username} after ${target} timed out`);
    pending.onUndeliverable?.(target);
    return;
  }

  log.info(`${tag} re-routing ${target} → ${next.kind} for ${username}`);
  pending.onRerouted?.(target, next.kind);
  const delivery: BridgedChannelMessage = {
    cruxUserId,
    username,
    msg,
    enqueuedAt: Date.now(),
  };
  dispatchTo(cruxUserId, next.kind, next.entry, delivery, {
    cruxUserId,
    username,
    msg,
    attempted,
    onRerouted: pending.onRerouted,
    onUndeliverable: pending.onUndeliverable,
  });
};

/**
 * Push a channel message onto the user's bridge. Picks exactly one online
 * device (pinned → desktop → cloud) and delivers to it. Returns the chosen
 * target so the caller can persist the sticky pin. If no device is online,
 * returns { delivered: false } — caller tells the channel user their agent
 * is offline.
 */
export const enqueueChannelMessage = (
  cruxUserId: string,
  username: string,
  msg: ChannelMessage,
  opts: EnqueueOptions = {},
): { delivered: boolean; target?: DeviceKind } => {
  const target = pickTarget(cruxUserId, opts.pinned);
  if (!target) {
    log.warn(`enqueue [${msg.channelType}:${msg.rawMessageId}] no subscriber for ${username} (cruxUser=${cruxUserId})`);
    return { delivered: false };
  }

  const delivery: BridgedChannelMessage = {
    cruxUserId,
    username,
    msg,
    enqueuedAt: Date.now(),
  };
  dispatchTo(cruxUserId, target.kind, target.entry, delivery, {
    cruxUserId,
    username,
    msg,
    attempted: new Set<DeviceKind>(),
    onRerouted: opts.onRerouted,
    onUndeliverable: opts.onUndeliverable,
  });

  log.info(`enqueue [${msg.channelType}:${msg.rawMessageId}] → ${target.kind} for ${username}${delivery.deliveryId ? ` (delivery=${delivery.deliveryId})` : ' (legacy, no ack)'}`);
  return { delivered: true, target: target.kind };
};

/**
 * Claim ownership of a delivery. The consumer calls this (via POST
 * /bridge/ack) on receipt, BEFORE processing. Returns { owner: true } when
 * the claim wins; { owner: false } when the delivery was already re-routed
 * (or never existed) — the caller must drop the message unprocessed.
 */
export const ackDelivery = (
  cruxUserId: string,
  device: DeviceKind,
  deliveryId: string,
): { owner: boolean } => {
  const pending = pendingAcks.get(deliveryId);
  if (!pending || pending.cruxUserId !== cruxUserId || pending.target !== device) {
    return { owner: false };
  }
  clearTimeout(pending.timer);
  pendingAcks.delete(deliveryId);
  return { owner: true };
};

/**
 * Pull (and clear) pending bridged messages for one (user, device). Used by
 * the SSE handler the moment a subscriber connects — flushes anything that
 * was enqueued during a brief reconnect window. Only the legacy non-ack path
 * feeds this buffer.
 */
export const drainChannelMessages = (cruxUserId: string, kind: DeviceKind): BridgedChannelMessage[] => {
  const key = queueKey(cruxUserId, kind);
  evictExpired(key);
  const q = queues.get(key);
  if (!q || q.length === 0) return [];
  queues.delete(key);
  return q;
};

/**
 * Subscribe to live channel-message deliveries for a (user, device). The
 * returned function removes the listener — call it on SSE disconnect to
 * avoid leaks. Latest-wins per kind: a new desktop subscription evicts the
 * previous desktop one but leaves a cloud subscription untouched (and vice
 * versa) — that coexistence IS the failover plumbing.
 */
export const subscribeChannelDeliveries = (
  cruxUserId: string,
  username: string,
  kind: DeviceKind,
  features: SubscriberFeatures,
  listener: Listener,
): (() => void) => {
  let kinds = listeners.get(cruxUserId);
  if (!kinds) {
    kinds = new Map();
    listeners.set(cruxUserId, kinds);
  }
  const entry: SubscriberEntry = { listener, features, connectedAt: Date.now(), username };
  kinds.set(kind, entry);
  return () => {
    const current = listeners.get(cruxUserId);
    // Only remove if WE are still the registered entry — a newer subscriber
    // of the same kind may have replaced us (latest-wins), and tearing that
    // one down on our stale disconnect would knock the live device offline.
    if (current?.get(kind) === entry) {
      current.delete(kind);
      if (current.size === 0) listeners.delete(cruxUserId);
    }
  };
};

/**
 * Find the cruxUserId of a live subscriber whose JWT slug matches `username`.
 * Used as the stale-identity fallback: a ChannelLink row can point at a dead
 * userId (account deleted/recreated, link made under an older generation)
 * while the same human's device is connected under the current userId. Slug
 * is @unique per account, so a slug match is the same user. Newest connection
 * wins if several userIds somehow carry the same slug (e.g. tokens minted
 * across environments sharing a JWT secret).
 */
export const findSubscriberBySlug = (username: string): string | null => {
  let best: { cruxUserId: string; connectedAt: number } | null = null;
  for (const [cruxUserId, kinds] of listeners) {
    for (const entry of kinds.values()) {
      if (entry.username === username && (!best || entry.connectedAt > best.connectedAt)) {
        best = { cruxUserId, connectedAt: entry.connectedAt };
      }
    }
  }
  return best?.cruxUserId ?? null;
};

// ── Generic device events (config_sync etc.) ──
// The channel_message listener above is purpose-built for the message
// pipeline; some features (encrypted key sync to the cloud device) need to
// push OTHER event types down the same SSE socket. The subscribe route
// registers a raw event sender per (user, kind) alongside the listener.

type DeviceEventSender = (event: string, data: unknown) => void;
const eventSenders = new Map<string, Map<DeviceKind, DeviceEventSender>>();

export const registerDeviceEventSender = (
  cruxUserId: string,
  kind: DeviceKind,
  sender: DeviceEventSender,
): (() => void) => {
  let byKind = eventSenders.get(cruxUserId);
  if (!byKind) {
    byKind = new Map();
    eventSenders.set(cruxUserId, byKind);
  }
  byKind.set(kind, sender);
  return () => {
    const current = eventSenders.get(cruxUserId);
    if (current?.get(kind) === sender) {
      current.delete(kind);
      if (current.size === 0) eventSenders.delete(cruxUserId);
    }
  };
};

/** Push a non-message event to one device's live SSE stream. False = device offline. */
export const sendDeviceEvent = (
  cruxUserId: string,
  kind: DeviceKind,
  event: string,
  data: unknown,
): boolean => {
  const sender = eventSenders.get(cruxUserId)?.get(kind);
  if (!sender) return false;
  try {
    sender(event, data);
    return true;
  } catch (err) {
    log.warn(`sendDeviceEvent ${event} → ${kind} for ${cruxUserId} failed: ${(err as Error)?.message}`);
    return false;
  }
};

/**
 * Snapshot of who is currently subscribed and queue sizes. Read-only; safe to
 * expose on a debug endpoint. Used to disentangle "app says offline but app is
 * on" — if the user's cruxUserId is in `subscribers` the SSE bridge is healthy
 * and the offline-notice came from a cruxUserId-key mismatch (stale channelLink
 * row); if it's not, the SSE consumer never connected.
 */
export const getSubscriberRegistry = (): {
  subscribers: Array<{ cruxUserId: string; username: string; kinds: DeviceKind[]; listenerCount: number }>;
  queues: Array<{ key: string; pending: number }>;
} => {
  const subscribers = Array.from(listeners.entries()).map(([cruxUserId, kinds]) => ({
    cruxUserId,
    username: kinds.values().next().value?.username ?? '',
    kinds: Array.from(kinds.keys()),
    listenerCount: kinds.size,
  }));
  const queueSnapshot = Array.from(queues.entries()).map(([key, q]) => ({
    key,
    pending: q.length,
  }));
  return { subscribers, queues: queueSnapshot };
};

/**
 * Forcibly drop a user's subscriber(s). With `kind`, only that device is
 * evicted (offline beacon, ack timeout, latest-wins replacement); without,
 * everything goes (legacy callers).
 */
export const evictSubscribersForUser = (cruxUserId: string, kind?: DeviceKind): void => {
  const kinds = listeners.get(cruxUserId);
  if (!kinds) return;
  if (kind) {
    kinds.delete(kind);
    queues.delete(queueKey(cruxUserId, kind));
    if (kinds.size === 0) listeners.delete(cruxUserId);
    return;
  }
  listeners.delete(cruxUserId);
  queues.delete(queueKey(cruxUserId, 'desktop'));
  queues.delete(queueKey(cruxUserId, 'cloud'));
};
