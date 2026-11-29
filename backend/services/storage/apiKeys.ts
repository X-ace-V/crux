// services/apiKeys.ts

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from './storage.js';
import { createLogger } from '../../utils/logger.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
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
  /** On-disk ciphertext we could not decrypt (wrong key); kept as is so a save never drops it. */
  locked?: string;
}

type ModelsData = Record<string, StoredKey>;
// On disk the key is encrypted (apiKeyEnc). Old installs have plaintext apiKey: migrated on load.
type DiskData = Record<string, { apiKey?: string; apiKeyEnc?: string; savedAt: string }>;

/** Resolve the models.json path — per-user (username required) */
const getModelsPath = (username?: string): string => {
  if (!username) throw new Error('username is required for per-user storage');
  return getUserPaths(username).modelsPath;
};

// Short-lived cache to avoid re-reading models.json from disk on every call
const modelsCache = new Map<string, { data: ModelsData; expiresAt: number }>();
const MODELS_CACHE_TTL = 10000;

const writeDisk = (data: ModelsData, userId?: string): void => {
  const disk: DiskData = {};
  for (const [id, k] of Object.entries(data)) {
    disk[id] = { apiKeyEnc: k.locked ?? encrypt(k.apiKey), savedAt: k.savedAt };
  }
  safeWriteJSON(getModelsPath(userId), disk);
};

const loadModels = (userId?: string): ModelsData => {
  if (!userId) return {};

  const key = userId;
  const cached = modelsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const disk = safeReadJSON<DiskData>(getModelsPath(userId), {});
  const data: ModelsData = {};
  let migrate = false;
  for (const [id, entry] of Object.entries(disk)) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.apiKeyEnc === 'string') {
      try { data[id] = { apiKey: decrypt(entry.apiKeyEnc), savedAt: entry.savedAt }; }
      catch { data[id] = { apiKey: '', savedAt: entry.savedAt, locked: entry.apiKeyEnc }; log.warn(`Could not decrypt the saved ${id} key`); }
    } else if (typeof entry.apiKey === 'string') {
      data[id] = { apiKey: entry.apiKey, savedAt: entry.savedAt };
      migrate = true;
    }
  }

  // One-shot migration: provider ID renamed from 'grok' → 'xai' to match
  // OpenCode/models.dev canonical naming. Move any legacy entry on first load.
  if (data.grok && !data.xai) {
    data.xai = data.grok;
    delete data.grok;
    migrate = true;
    log.info('Migrated legacy API key entry: grok → xai');
  }
  if (migrate) writeDisk(data, userId);

  modelsCache.set(key, { data, expiresAt: Date.now() + MODELS_CACHE_TTL });
  return data;
};

const saveModels = (data: ModelsData, userId?: string): void => {
  writeDisk(data, userId);
  // Invalidate cache on write
  modelsCache.delete(userId || '__global__');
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
};

export const deleteProviderKey = (providerId: string, userId?: string): boolean => {
  const data = loadModels(userId);
  if (!data[providerId]) return false;
  delete data[providerId];
  saveModels(data, userId);
  log.info(`Deleted key for ${providerId}`);
  return true;
};

export const getAllProviderKeys = (userId?: string): Array<{ id: string; apiKey: string }> => {
  const data = loadModels(userId);
  return Object.entries(data)
    .filter(([, value]) => !!value.apiKey)
    .map(([id, value]) => ({ id, apiKey: value.apiKey }));
};
