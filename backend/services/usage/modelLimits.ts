// services/usage/modelLimits.ts
//
// Looks up per-model context-window limits from the OpenCode SDK's provider
// list and memoizes the result for the lifetime of the process. Mirrors the
// modelPricing.ts pattern. Limits come from the SDK's live catalog — never
// hardcoded — via client.provider.list() → provider.models[id].limit.

import type { OpencodeClient } from '@opencode-ai/sdk';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LIMITS');

export interface ModelLimit {
  context: number; // total context-window tokens
  output: number;  // max output tokens
}

// providerId → modelId → limit
type LimitMap = Record<string, Record<string, ModelLimit>>;

let cache: LimitMap | null = null;
let inflight: Promise<LimitMap | null> | null = null;

const buildFromResponse = (all: any[]): LimitMap => {
  const map: LimitMap = {};
  for (const provider of all || []) {
    if (!provider?.id || !provider?.models) continue;
    const models: Record<string, ModelLimit> = {};
    for (const [modelId, model] of Object.entries<any>(provider.models)) {
      const l = model?.limit;
      if (!l) continue;
      models[modelId] = {
        context: typeof l.context === 'number' ? l.context : 0,
        output: typeof l.output === 'number' ? l.output : 0,
      };
    }
    map[provider.id] = models;
  }
  return map;
};

const loadLimits = async (client: OpencodeClient): Promise<LimitMap | null> => {
  try {
    const res = await client.provider.list();
    const all = (res as any)?.data?.all || (res as any)?.all || [];
    const map = buildFromResponse(all);
    const providerCount = Object.keys(map).length;
    const modelCount = Object.values(map).reduce((n, m) => n + Object.keys(m).length, 0);
    log.info(`Loaded limits: ${providerCount} providers, ${modelCount} models`);
    return map;
  } catch (err) {
    log.error('Failed to load limits from SDK:', err);
    return null;
  }
};

const ensureLimits = async (client: OpencodeClient): Promise<LimitMap | null> => {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = loadLimits(client).then((result) => {
    if (result) cache = result;
    inflight = null;
    return result;
  });
  return inflight;
};

export const getModelLimit = async (
  client: OpencodeClient | null,
  providerId: string,
  modelId: string,
): Promise<ModelLimit | null> => {
  if (!client) return null;
  const map = await ensureLimits(client);
  if (!map) return null;
  return map[providerId]?.[modelId] || null;
};

// For tests / manual refresh.
export const clearLimitCache = (): void => {
  cache = null;
};
