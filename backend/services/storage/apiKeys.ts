// services/apiKeys.ts

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from './storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('API_KEYS');

const VALID_PROVIDERS = [
  'openai', 'anthropic', 'google', 'xai',
  'openrouter', 'tavily',
  'deepgram', // STT-only - Live Assist requires this key
] as const;

type ProviderId = typeof VALID_PROVIDERS[number];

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

export const isValidProvider = (id: string): id is ProviderId => {
  return VALID_PROVIDERS.includes(id as ProviderId);
};

export const getStoredProviders = (userId?: string): Array<{ id: string; hasKey: boolean; savedAt?: string }> => {
  const data = loadModels(userId);
  return VALID_PROVIDERS.map((id) => ({
    id,
    hasKey: !!data[id]?.apiKey,
    savedAt: data[id]?.savedAt,
  }));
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
