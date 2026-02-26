// services/apiKeys.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, '..', 'data');
const MODELS_FILE = path.join(DATA_DIR, 'models.json');

const VALID_PROVIDERS = [
  'openai', 'anthropic', 'google', 'deepseek',
  'moonshot', 'zai', 'minimax', 'grok', 'qwen',
] as const;

type ProviderId = typeof VALID_PROVIDERS[number];

interface StoredKey {
  apiKey: string;
  savedAt: string;
}

type ModelsData = Record<string, StoredKey>;

const ensureDataDir = (): void => {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
};

const loadModels = (): ModelsData => {
  ensureDataDir();

  if (!fs.existsSync(MODELS_FILE)) {
    saveModels({});
    return {};
  }

  try {
    const data = fs.readFileSync(MODELS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error('[ApiKeys] Failed to load:', err);
    return {};
  }
};

const saveModels = (data: ModelsData): void => {
  ensureDataDir();

  try {
    fs.writeFileSync(MODELS_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('[ApiKeys] Failed to save:', err);
  }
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
