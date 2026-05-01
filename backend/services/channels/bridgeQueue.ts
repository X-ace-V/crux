// services/channels/bridgeQueue.ts
// Per-user message queue + listener registry for the channels bridge.
//
// Channels run as a *split process* in production: bot adapters (Discord
// gateway, Telegram polling, WhatsApp Baileys) live on the hosted backend
// because they need 24/7 connections, but every user's data — files, API
// keys, opencode sessions, MCPs — lives on their local Electron-bundled
// backend. This queue is the wire between them.
//
// Lifecycle of one inbound DM:
//   1. Hosted bot adapter receives a message from Discord/TG/WA.
//   2. Hosted resolves channelLink (Postgres) → cruxUserId + username.
//   3. Hosted calls enqueueChannelMessage(cruxUserId, payload).
//   4. The user's local app, subscribed via SSE long-poll on
//      /api/channels/bridge/subscribe, receives the event.
//   5. Local runs the existing channelRouter pipeline against its own
//      filesystem, posts the response back via /bridge/reply.
//   6. Hosted's bot adapter dispatches the reply via the gateway.
//
// Queue is in-memory only — fine because each delivery is sub-second when
// the local subscriber is online, and the offline-policy is "tell the user
// their app is offline" rather than "queue indefinitely". A short TTL
// guards against ghosts (subscriber dies mid-deliver, etc.).
//
// Mirrors the shape of services/mcp/oauthQueue.ts intentionally — the
// pattern is the same, only the payload differs.

import type { ChannelMessage } from '../../types/channel.js';
import { createLogger } from '../../utils/logger.js';

// [trace] DEBUG INSTRUMENTATION — channels-not-responding investigation.
// Every log call below tagged with `// [trace]` is part of this set. To revert
// the entire instrumentation: `git grep -n "// \[trace\]" backend/` then
// remove every flagged line + this header.
const log = createLogger('CHAN-BRIDGE-Q'); // [trace]

// ── Timing ──
const QUEUE_TTL_MS = 30 * 1000;

export interface BridgedChannelMessage {
  cruxUserId: string;
  username: string;       // Crux user slug — local uses this to scope DB / paths
  msg: ChannelMessage;
  enqueuedAt: number;
}

type Listener = (delivery: BridgedChannelMessage) => void;

const queues = new Map<string, BridgedChannelMessage[]>();
const listeners = new Map<string, Set<Listener>>();

const evictExpired = (cruxUserId: string): void => {
  const q = queues.get(cruxUserId);
  if (!q) return;
  const now = Date.now();
  const fresh = q.filter((d) => now - d.enqueuedAt < QUEUE_TTL_MS);
  if (fresh.length === 0) queues.delete(cruxUserId);
  else queues.set(cruxUserId, fresh);
};

/**
 * Push a channel message onto a user's bridge queue. If a SSE consumer is
 * connected (the user's desktop app is open), the listener fires synchronously
 * and the queued copy is consumed on the next drain. If no consumer is
 * connected, returns false — caller is responsible for telling the channel
 * user that their Crux app is offline.
 */
export const enqueueChannelMessage = (
  cruxUserId: string,
  username: string,
  msg: ChannelMessage,
): { delivered: boolean } => {
  const userListeners = listeners.get(cruxUserId);
  const hasSubscriber = !!(userListeners && userListeners.size > 0);
  if (!hasSubscriber) {
    log.warn(`enqueue [${msg.channelType}:${msg.rawMessageId}] no subscriber for ${username} (cruxUser=${cruxUserId})`); // [trace]
    return { delivered: false };
  }

  const entry: BridgedChannelMessage = {
    cruxUserId,
    username,
    msg,
    enqueuedAt: Date.now(),
  };
  const q = queues.get(cruxUserId) ?? [];
  q.push(entry);
  queues.set(cruxUserId, q);

  let dispatched = 0; // [trace]
  for (const listener of userListeners) {
    try { listener(entry); dispatched++; } catch (err) {
      log.error(`enqueue [${msg.channelType}:${msg.rawMessageId}] listener threw:`, err); // [trace]
    }
  }
  log.info(`enqueue [${msg.channelType}:${msg.rawMessageId}] delivered to ${dispatched}/${userListeners.size} listener(s) for ${username}`); // [trace]

  return { delivered: true };
};

/**
 * Pull (and clear) all pending bridged messages for the user. Used by the
 * SSE handler the moment a subscriber connects — flushes anything that was
 * enqueued during a brief reconnect window.
 */
export const drainChannelMessages = (cruxUserId: string): BridgedChannelMessage[] => {
  evictExpired(cruxUserId);
  const q = queues.get(cruxUserId);
  if (!q || q.length === 0) return [];
  queues.delete(cruxUserId);
  return q;
};

/**
 * Subscribe to live channel-message deliveries for a user. The returned
 * function removes the listener — call it on SSE disconnect to avoid leaks.
 *
 * Multi-device note: multiple subscribers per cruxUserId is allowed at the
 * data-structure level; the route handler decides the policy (current v0:
 * latest subscriber wins; older subscribers are evicted server-side).
 */
export const subscribeChannelDeliveries = (
  cruxUserId: string,
  listener: Listener,
): (() => void) => {
  let userListeners = listeners.get(cruxUserId);
  if (!userListeners) {
    userListeners = new Set();
    listeners.set(cruxUserId, userListeners);
  }
  userListeners.add(listener);
  return () => {
    userListeners?.delete(listener);
    if (userListeners?.size === 0) listeners.delete(cruxUserId);
  };
};

/**
 * Whether the user currently has a live subscriber. Used by the bridge to
 * decide between "deliver to local" and "tell user their Crux is offline".
 */
export const hasActiveSubscriber = (cruxUserId: string): boolean => {
  const userListeners = listeners.get(cruxUserId);
  return !!(userListeners && userListeners.size > 0);
};

/**
 * Snapshot of who is currently subscribed and queue sizes. Read-only; safe to
 * expose on a debug endpoint. Used to disentangle "app says offline but app is
 * on" — if the user's cruxUserId is in `subscribers` the SSE bridge is healthy
 * and the offline-notice came from a cruxUserId-key mismatch (stale channelLink
 * row); if it's not, the SSE consumer never connected.
 */
export const getSubscriberRegistry = (): {
  subscribers: Array<{ cruxUserId: string; listenerCount: number }>;
  queues: Array<{ cruxUserId: string; pending: number }>;
} => {
  const subscribers = Array.from(listeners.entries()).map(([cruxUserId, set]) => ({
    cruxUserId,
    listenerCount: set.size,
  }));
  const queueSnapshot = Array.from(queues.entries()).map(([cruxUserId, q]) => ({
    cruxUserId,
    pending: q.length,
  }));
  return { subscribers, queues: queueSnapshot };
};

/**
 * Forcibly drop all subscribers for a user. Used when a newer connection
 * supersedes an older one (latest-wins policy) so the older device stops
 * receiving messages addressed to the user.
 */
export const evictSubscribersForUser = (cruxUserId: string): void => {
  listeners.delete(cruxUserId);
  queues.delete(cruxUserId);
};
