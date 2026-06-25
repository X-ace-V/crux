// services/storage/subscriptions.ts
//
// Per-user store of connected provider SUBSCRIPTIONS (OAuth "bring your own
// subscription" — ChatGPT Plus/Pro, GitHub Copilot, xAI SuperGrok). This is the
// OAuth sibling of apiKeys.ts (which holds bring-your-own-KEY credentials):
//   • apiKeys.ts        → { provider: { apiKey } }            (plaintext, env-injected)
//   • subscriptions.ts  → { provider: { access, refresh } }  (ENCRYPTED, auth.set-injected)
//
// OAuth tokens are bearer credentials with a refresh grant, so unlike API keys
// they are encrypted at rest with the same AES-256-GCM box used for MCP tokens.
// opencode itself owns the live token in its auth.json and refreshes it on demand;
// this store is Crux's per-user mirror so the connection survives auth.json wipes,
// flows through the existing cloud-device config sync, and is scoped per user.

import path from 'path';
import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from './storage.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SUBSCRIPTIONS');

// Providers that opencode 1.16.x exposes a subscription OAuth flow for (confirmed
// via the running binary's GET /provider/auth registry). Anthropic/Claude is
// intentionally absent — opencode ships no Claude subscription OAuth, so Claude
// stays bring-your-own-API-key only.
export const SUBSCRIPTION_PROVIDERS = ['openai', 'github-copilot', 'xai'] as const;
export type SubscriptionProviderId = typeof SUBSCRIPTION_PROVIDERS[number];

export const isSubscriptionProvider = (id: string): id is SubscriptionProviderId =>
  (SUBSCRIPTION_PROVIDERS as readonly string[]).includes(id);

// On-disk shape. `access`/`refresh` are AES-256-GCM ciphertext ("iv:tag:ct").
// `expires` (epoch ms) and the labels are not secret and stay plaintext so the
// UI / sync layer can reason about them without decrypting.
interface StoredSubscription {
  access: string;      // encrypted
  refresh: string;     // encrypted
  expires: number;     // epoch ms — when the access token expires
  methodLabel: string; // e.g. "ChatGPT Pro/Plus (browser)"
  connectedAt: string; // ISO timestamp
  // Entitled model ids captured at connect time (while a server held the token).
  // Served to the picker so it doesn't depend on a live server being up later.
  models?: string[];
}

type SubscriptionsData = Record<string, StoredSubscription>;

// Decrypted token as handed to opencode's auth.set / written into auth.json.
export interface SubscriptionToken {
  access: string;
  refresh: string;
  expires: number;
}

// subscriptions.json lives next to the user's models.json in their per-user dir.
const getSubscriptionsPath = (username?: string): string => {
  if (!username) throw new Error('username is required for per-user subscription storage');
  return path.join(path.dirname(getUserPaths(username).modelsPath), 'subscriptions.json');
};

// Short-lived cache mirrors apiKeys.ts — avoids re-reading + re-decrypting on every spawn.
const cache = new Map<string, { data: SubscriptionsData; expiresAt: number }>();
const CACHE_TTL_MS = 10_000;

const load = (userId?: string): SubscriptionsData => {
  if (!userId) return {};
  const cached = cache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const data = safeReadJSON<SubscriptionsData>(getSubscriptionsPath(userId), {});
  cache.set(userId, { data, expiresAt: Date.now() + CACHE_TTL_MS });
  return data;
};

const save = (data: SubscriptionsData, userId?: string): void => {
  safeWriteJSON(getSubscriptionsPath(userId), data);
  if (userId) cache.delete(userId);
};

// Cloud-sync hook — same pattern as apiKeys.setApiKeysChangedListener. The
// desktop registers this at startup to push the encrypted snapshot to the
// user's cloud device. A plain callback (not an import) keeps this module free
// of cloud/network deps and import cycles.
type SubscriptionsChangedListener = (userId?: string) => void;
let changedListener: SubscriptionsChangedListener | null = null;

export const setSubscriptionsChangedListener = (listener: SubscriptionsChangedListener | null): void => {
  changedListener = listener;
};

const notifyChanged = (userId?: string): void => {
  try { changedListener?.(userId); } catch { /* sync must never break a token write */ }
};

/** Provider ids the user has a connected subscription for. */
export const getConnectedSubscriptionIds = (userId?: string): string[] => {
  return Object.keys(load(userId));
};

export const isSubscriptionConnected = (providerId: string, userId?: string): boolean => {
  return !!load(userId)[providerId];
};

/** Connection metadata for the UI (no secrets). */
export const getSubscriptionStatus = (userId?: string): Array<{
  id: string; methodLabel: string; connectedAt: string; expires: number;
}> => {
  return Object.entries(load(userId)).map(([id, s]) => ({
    id, methodLabel: s.methodLabel, connectedAt: s.connectedAt, expires: s.expires,
  }));
};

/** Decrypted token for one provider, or null. */
export const getSubscriptionToken = (providerId: string, userId?: string): SubscriptionToken | null => {
  const stored = load(userId)[providerId];
  if (!stored) return null;
  try {
    return { access: decrypt(stored.access), refresh: decrypt(stored.refresh), expires: stored.expires };
  } catch (err) {
    log.error(`Failed to decrypt subscription token for ${providerId}: ${(err as Error)?.message || err}`);
    return null;
  }
};

/** All connected providers with decrypted tokens — used to seed a fresh session. */
export const getAllSubscriptionTokens = (userId?: string): Array<{ id: string } & SubscriptionToken> => {
  const out: Array<{ id: string } & SubscriptionToken> = [];
  for (const id of Object.keys(load(userId))) {
    const token = getSubscriptionToken(id, userId);
    if (token) out.push({ id, ...token });
  }
  return out;
};

export const saveSubscription = (
  providerId: string,
  token: SubscriptionToken,
  methodLabel: string,
  models: string[],
  userId?: string,
): void => {
  if (!isSubscriptionProvider(providerId)) {
    throw new Error(`Not a subscription-capable provider: "${providerId}"`);
  }
  const data = load(userId);
  data[providerId] = {
    access: encrypt(token.access),
    refresh: encrypt(token.refresh),
    expires: token.expires,
    methodLabel,
    connectedAt: new Date().toISOString(),
    models,
  };
  save(data, userId);
  log.info(`Saved subscription for ${providerId} (${models.length} model(s))`);
  notifyChanged(userId);
};

/** Entitled model ids captured for a connected sub (empty if none stored). */
export const getSubscriptionModels = (providerId: string, userId?: string): string[] => {
  return load(userId)[providerId]?.models ?? [];
};

/** Update just the cached model list for a connected sub (preserves the token). */
export const setSubscriptionModels = (providerId: string, models: string[], userId?: string): void => {
  const data = load(userId);
  if (!data[providerId]) return;
  data[providerId] = { ...data[providerId], models };
  save(data, userId);
  notifyChanged(userId);
};

/**
 * Refresh the stored access/refresh/expires from a newer token opencode wrote to
 * its auth.json (it rotates these on refresh). Preserves methodLabel/connectedAt.
 * No-op + false if the provider isn't connected. Does NOT fire the change
 * listener by default — call with notify=true only on a user-visible change.
 */
export const updateSubscriptionToken = (
  providerId: string,
  token: SubscriptionToken,
  userId?: string,
  notify = false,
): boolean => {
  const data = load(userId);
  const existing = data[providerId];
  if (!existing) return false;
  data[providerId] = {
    ...existing,
    access: encrypt(token.access),
    refresh: encrypt(token.refresh),
    expires: token.expires,
  };
  save(data, userId);
  if (notify) notifyChanged(userId);
  return true;
};

export const deleteSubscription = (providerId: string, userId?: string): boolean => {
  const data = load(userId);
  if (!data[providerId]) return false;
  delete data[providerId];
  save(data, userId);
  log.info(`Deleted subscription for ${providerId}`);
  notifyChanged(userId);
  return true;
};

// ── Cloud sync (mirrors apiKeys getModelsSnapshot / replaceAllProviderKeys) ──

/** Raw encrypted snapshot — safe to ship through config sync as-is (still ciphertext). */
export const getSubscriptionsSnapshot = (userId?: string): SubscriptionsData => {
  return { ...load(userId) };
};

/**
 * Full-replace from a synced snapshot (cloud device applying a config_sync).
 * The blob is already-encrypted ciphertext from the desktop and the cloud device
 * shares the sync secret, so it is stored verbatim. Deliberately does NOT fire
 * the change listener — the desktop is the single writer; echoing back would loop.
 */
export const replaceAllSubscriptions = (
  subscriptions: SubscriptionsData,
  userId?: string,
): void => {
  const data: SubscriptionsData = {};
  for (const [id, value] of Object.entries(subscriptions ?? {})) {
    if (!isSubscriptionProvider(id) || !value?.access || !value?.refresh) continue;
    data[id] = value;
  }
  save(data, userId);
  log.info(`Replaced subscriptions from sync (${Object.keys(data).length} provider(s))`);
};
