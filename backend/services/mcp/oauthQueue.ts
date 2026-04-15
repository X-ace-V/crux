// services/mcp/oauthQueue.ts
// Per-user pending-delivery queue for OAuth tokens. Hosted enqueues here right
// after a successful OAuth callback; the local backend drains it via the
// long-poll SSE at GET /api/mcp/oauth/drain.
//
// Lifecycle of one delivery:
//   1. User clicks "Connect GitHub" in the local app → local opens hosted
//      /api/mcp/:id/oauth/start in a system browser.
//   2. User authorizes on github.com → GitHub redirects to hosted
//      /api/mcp/oauth/callback.
//   3. Hosted exchanges code for tokens, then enqueueOAuthDelivery() pushes
//      { mcpId, payload } onto the per-user queue.
//   4. Local backend's drain SSE consumer receives the event, encrypts the
//      payload with its per-install ENCRYPTION_KEY, writes to SQLite via
//      services/storage/database.upsertMcpConnection.
//
// Queue is in-memory only — fine because:
//   - Per-user queue holds at most a handful of pending deliveries
//   - 10-minute TTL discards anything the user never pulled
//   - On hosted restart, the user just re-clicks "Connect" and the OAuth
//     flow runs again
//
// On hosted restart with a connected SSE consumer, the consumer reconnects
// and starts a fresh queue — no replay needed, since it would only matter
// for tokens delivered DURING the brief restart window.

const TTL_MS = 10 * 60 * 1000;

export interface PendingOauthDelivery {
  mcpId: string;
  /** Encrypted-at-rest payload as the local backend will store it. Hosted does
   *  NOT encrypt — the payload travels over TLS to the local SSE consumer,
   *  which encrypts with its own ENCRYPTION_KEY before writing to disk. */
  payload: Record<string, unknown>;
  /** Optional account hint shown to the user (gmail address, github login). */
  accountEmail?: string | null;
  enqueuedAt: number;
}

type Listener = (delivery: PendingOauthDelivery) => void;

const queues = new Map<string, PendingOauthDelivery[]>();
const listeners = new Map<string, Set<Listener>>();

const evictExpired = (userId: string): void => {
  const q = queues.get(userId);
  if (!q) return;
  const now = Date.now();
  const fresh = q.filter((d) => now - d.enqueuedAt < TTL_MS);
  if (fresh.length === 0) queues.delete(userId);
  else queues.set(userId, fresh);
};

/**
 * Push a delivery onto a user's queue. If a SSE consumer is currently
 * connected, the listener fires synchronously and the queued copy is
 * eligible for cleanup on the next drain pull. If no consumer is
 * connected, the delivery sits in the queue until it expires or the
 * consumer reconnects.
 */
export const enqueueOAuthDelivery = (
  userId: string,
  delivery: Omit<PendingOauthDelivery, 'enqueuedAt'>,
): void => {
  const entry: PendingOauthDelivery = { ...delivery, enqueuedAt: Date.now() };
  const q = queues.get(userId) ?? [];
  q.push(entry);
  queues.set(userId, q);

  const userListeners = listeners.get(userId);
  if (userListeners) {
    for (const listener of userListeners) {
      try { listener(entry); } catch { /* listener errors mustn't break enqueue */ }
    }
  }
};

/**
 * Pull (and clear) all pending deliveries for the user. Used by the SSE
 * drain handler when it first opens — flushes anything that was enqueued
 * before the consumer connected.
 */
export const drainForUser = (userId: string): PendingOauthDelivery[] => {
  evictExpired(userId);
  const q = queues.get(userId);
  if (!q || q.length === 0) return [];
  queues.delete(userId);
  return q;
};

/**
 * Subscribe to live deliveries for a user. The returned function removes
 * the listener — call it on SSE disconnect to avoid leaks.
 */
export const subscribeOAuthDeliveries = (userId: string, listener: Listener): (() => void) => {
  let userListeners = listeners.get(userId);
  if (!userListeners) {
    userListeners = new Set();
    listeners.set(userId, userListeners);
  }
  userListeners.add(listener);
  return () => {
    userListeners?.delete(listener);
    if (userListeners?.size === 0) listeners.delete(userId);
  };
};
