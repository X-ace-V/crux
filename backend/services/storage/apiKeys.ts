// services/apiKeys.ts

import { MODELS_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from './storage.js';

const VALID_PROVIDERS = [
  'openai', 'anthropic', 'google', 'deepseek',
  'moonshot', 'zai', 'minimax', 'grok', 'qwen',
  'tavily',
] as const;

type ProviderId = typeof VALID_PROVIDERS[number];

interface StoredKey {
  apiKey: string;
  savedAt: string;
}

type ModelsData = Record<string, StoredKey>;

const loadModels = (): ModelsData => {
  return safeReadJSON<ModelsData>(MODELS_PATH, {});
};

const saveModels = (data: ModelsData): void => {
  safeWriteJSON(MODELS_PATH, data);
};

export const isValidProvider = (id: string): id is ProviderId => {
  return VALID_PROVIDERS.includes(id as ProviderId);
};

export const getStoredProviders = (): Array<{ id: string; hasKey: boolean; savedAt?: string }> => {
  const data = loadModels();
  return VALID_PROVIDERS.map((id) => ({
    id,
    hasKey: !!data[id]?.apiKey,
    savedAt: data[id]?.savedAt,
  }));
};

export const getProviderKey = (providerId: string): string | null => {
  const data = loadModels();
  return data[providerId]?.apiKey || null;
};

export const hasProviderKey = (providerId: string): boolean => {
  return !!getProviderKey(providerId);
};

export const saveProviderKey = (providerId: string, apiKey: string): void => {
  const data = loadModels();
  data[providerId] = {
    apiKey,
    savedAt: new Date().toISOString(),
  };
  saveModels(data);
  console.log(`[ApiKeys] Saved key for ${providerId}`);
};

export const deleteProviderKey = (providerId: string): boolean => {
  const data = loadModels();
  if (!data[providerId]) return false;
  delete data[providerId];
  saveModels(data);
  console.log(`[ApiKeys] Deleted key for ${providerId}`);
  return true;
};

export const getAllProviderKeys = (): Array<{ id: string; apiKey: string }> => {
  const data = loadModels();
  return Object.entries(data)
    .filter(([, value]) => !!value.apiKey)
    .map(([id, value]) => ({ id, apiKey: value.apiKey }));
};
