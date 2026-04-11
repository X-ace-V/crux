// services/storage/activeUsers.ts
// In-memory registry of users that have authenticated in the CURRENT process.
//
// Background jobs (summary sweeper, catch-up, TTL purge) historically scanned
// the filesystem under CRUX_DATA_DIR and treated every directory as a "user".
// That made them fire LLM calls and DB writes for users who exist on disk but
// have never logged in this process — wasted work, plus stuck warnings like
// "Database not initialized for: <user>" when a fire-and-forget chain escapes
// the per-request AsyncLocalStorage scope.
//
// Background jobs should now iterate `getActiveUsers()` instead of the disk.
// `markUserActive()` is called from the Fastify onRequest hook the first time
// a slug authenticates this process, and from channel adapters (Telegram /
// Discord) when an inbound message resolves to a known user.

const activeUsers = new Set<string>();
type ActivateListener = (username: string) => void;
const listeners: ActivateListener[] = [];

/**
 * Register `username` as active in this process. Returns `true` if this is
 * the FIRST time this username has been seen since boot — caller can use that
 * to fire a one-shot per-user catch-up (so cold logins still get summarized
 * even though the global startup catch-up no longer runs for them).
 */
export const markUserActive = (username: string): boolean => {
  if (activeUsers.has(username)) return false;
  activeUsers.add(username);
  for (const listener of listeners) {
    try {
      listener(username);
    } catch {
      // Listener errors must never break auth — swallow.
    }
  }
  return true;
};

/** Snapshot of usernames that have been seen this process. */
export const getActiveUsers = (): string[] => Array.from(activeUsers);

/** True if this username has authenticated at least once this process. */
export const isUserActive = (username: string): boolean => activeUsers.has(username);

/**
 * Subscribe to first-time activations. Listeners fire synchronously inside
 * `markUserActive()`, so anything async should be wrapped in its own promise
 * inside the listener.
 */
export const onUserActivated = (listener: ActivateListener): void => {
  listeners.push(listener);
};
