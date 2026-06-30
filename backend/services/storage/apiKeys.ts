// services/apiKeys.ts

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from './storage.js';
import { createLogger } from '../../utils/logger.js';
import { isCatalogProvider } from '../providers/opencodeCatalog.js';

const log = createLogger('API_KEYS');

// Featured providers, always shown in the Keys UI. Any OTHER provider id is
// accepted too as long as it exists in the opencode catalog (the user connected
// it via the "Connect a provider" picker) — see isValidProvider.
const VALID_PROVIDERS = [
  'openai', 'anthropic', 'google', 'xai',
  'openrouter', 'tavily',
  // opencode Zen/Go gateway: ONE key (from opencode.ai/auth) authenticates BOTH
  // the `opencode` (Zen) and `opencode-go` (Go) providers, so only `opencode` is
  // stored — opencode-go shares the same OPENCODE_API_KEY.
  'opencode',
  'deepgram', // STT-only - Live Assist requires this key
] as const;

type ProviderId = typeof VALID_PROVIDERS[number];

const isFeaturedProvider = (id: string): boolean => VALID_PROVIDERS.includes(id as ProviderId);

// opencode Zen/Go (first-party gateway) are keyless by design: their free cost-0
// models work with no key at all, and paid models return a clear payment error at
// request time rather than being blocked or warned about up front. Treated like
// local providers at every key gate, so a missing key is never a misconfiguration.
export const KEYLESS_PROVIDERS = new Set(['opencode', 'opencode-go']);

interface StoredKey {
  apiKey: string;
  savedAt: string;
}

type ModelsData = Record<string, StoredKey>;

/** Resolve the models.json path — per-user (username required) */
const getModelsPath = (username?: string): string => {
  if (!username) throw new Error('username is required for per-user storage');
  return getUserPaths(username).modelsPath;
};

// Short-lived cache to avoid re-reading models.json from disk on every call
const modelsCache = new Map<string, { data: ModelsData; expiresAt: number }>();
const MODELS_CACHE_TTL = 10000;

const loadModels = (userId?: string): ModelsData => {
  if (!userId) return {};

  const key = userId;
  const cached = modelsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const data = safeReadJSON<ModelsData>(getModelsPath(userId), {});

  // One-shot migration: provider ID renamed from 'grok' → 'xai' to match
  // OpenCode/models.dev canonical naming. Move any legacy entry on first load.
  if (data.grok && !data.xai) {
    data.xai = data.grok;
    delete data.grok;
    safeWriteJSON(getModelsPath(userId), data);
    log.info('Migrated legacy API key entry: grok → xai');
  }

  modelsCache.set(key, { data, expiresAt: Date.now() + MODELS_CACHE_TTL });
  return data;
};

const saveModels = (data: ModelsData, userId?: string): void => {
  safeWriteJSON(getModelsPath(userId), data);
  // Invalidate cache on write
  modelsCache.delete(userId || '__global__');
};

// Fired after any user-initiated key write (save/delete) so the desktop can
// sync the snapshot to the user's cloud device. Registered at startup by
// server-local.ts (desktop only) — a plain callback instead of an import so
// this storage module stays free of cloud/network dependencies (and cycles).
type KeysChangedListener = (userId?: string) => void;
let keysChangedListener: KeysChangedListener | null = null;

export const setApiKeysChangedListener = (listener: KeysChangedListener | null): void => {
  keysChangedListener = listener;
};

const notifyKeysChanged = (userId?: string): void => {
  try { keysChangedListener?.(userId); } catch { /* sync must never break key saves */ }
};

// A key may be stored for a featured provider OR any provider in the opencode
// catalog (the long-tail ones connected via the "Connect a provider" picker).
export const isValidProvider = (id: string): boolean => {
  return isFeaturedProvider(id) || isCatalogProvider(id);
};

export const getStoredProviders = (userId?: string): Array<{ id: string; hasKey: boolean; savedAt?: string }> => {
  const data = loadModels(userId);
  const featured = VALID_PROVIDERS.map((id) => ({
    id,
    hasKey: !!data[id]?.apiKey,
    savedAt: data[id]?.savedAt,
  }));
  // Long-tail providers the user connected via the catalog picker — surface them
  // so the Keys list shows everything configured, not just the featured set.
  const extra = Object.keys(data)
    .filter((id) => !isFeaturedProvider(id) && !!data[id]?.apiKey)
    .map((id) => ({ id, hasKey: true, savedAt: data[id]?.savedAt }));
  return [...featured, ...extra];
};

export const getProviderKey = (providerId: string, userId?: string): string | null => {
  const data = loadModels(userId);
  return data[providerId]?.apiKey || null;
};

export const hasProviderKey = (providerId: string, userId?: string): boolean => {
  return !!getProviderKey(providerId, userId);
};

export const saveProviderKey = (providerId: string, apiKey: string, userId?: string): void => {
  const data = loadModels(userId);
  data[providerId] = {
    apiKey,
    savedAt: new Date().toISOString(),
  };
  saveModels(data, userId);
  log.info(`Saved key for ${providerId}`);
  notifyKeysChanged(userId);
};

export const deleteProviderKey = (providerId: string, userId?: string): boolean => {
  const data = loadModels(userId);
  if (!data[providerId]) return false;
  delete data[providerId];
  saveModels(data, userId);
  log.info(`Deleted key for ${providerId}`);
  notifyKeysChanged(userId);
  return true;
};

/** Raw models.json snapshot — used to build cloud-sync payloads. */
export const getModelsSnapshot = (userId?: string): ModelsData => {
  return { ...loadModels(userId) };
};

/**
 * Full-replace models.json from a synced snapshot (cloud device applying a
 * config_sync). Unknown provider ids are dropped; deletions happen naturally
 * because the snapshot is the entire desired state. Deliberately does NOT
 * fire the change listener — the desktop is the single writer and echoing a
 * synced snapshot back out would loop.
 */
export const replaceAllProviderKeys = (
  models: Record<string, { apiKey?: string; savedAt?: string }>,
  userId?: string,
): void => {
  const data: ModelsData = {};
  for (const [id, value] of Object.entries(models ?? {})) {
    if (!isValidProvider(id) || !value?.apiKey) continue;
    data[id] = { apiKey: value.apiKey, savedAt: value.savedAt || new Date().toISOString() };
  }
  saveModels(data, userId);
  log.info(`Replaced provider keys from sync (${Object.keys(data).length} provider(s))`);
};

export const getAllProviderKeys = (userId?: string): Array<{ id: string; apiKey: string }> => {
  const data = loadModels(userId);
  return Object.entries(data)
    .filter(([, value]) => !!value.apiKey)
    .map(([id, value]) => ({ id, apiKey: value.apiKey }));
};

// Hosted-backend variant: per-user API keys live on the user's *local*
// Electron filesystem (saveProviderKeyRoute is in routes/local.ts), so
// when a channel message arrives on the hosted backend the per-user store
// is always empty. Fall back to a shared GEMINI_API_KEY env var so the
// channel pipeline can still drive AI replies. Scoped to the channel
// callsite — local user-facing endpoints keep returning the literal user
// key set so the UI doesn't pretend a key is configured when it isn't.
export const getProviderKeysForChannel = (userId?: string): Array<{ id: string; apiKey: string }> => {
  const keys = getAllProviderKeys(userId);
  if (keys.length === 0 && process.env.GEMINI_API_KEY) {
    return [{ id: 'google', apiKey: process.env.GEMINI_API_KEY }];
  }
  return keys;
};
