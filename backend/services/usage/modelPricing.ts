// services/usage/modelPricing.ts
//
// Looks up per-model pricing from the OpenCode SDK's provider list and
// memoizes the result for the lifetime of the process. Prices are the
// SDK's $/million-tokens figures; helpers return per-token unit prices.

import type { OpencodeClient } from '@opencode-ai/sdk';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('PRICING');

export interface ModelUnitPrice {
  input: number;       // $ per token
  output: number;      // $ per token
  cacheRead: number;   // $ per token
  cacheWrite: number;  // $ per token
}

// providerId → modelId → unit price ($ per token)
type PricingMap = Record<string, Record<string, ModelUnitPrice>>;

let cache: PricingMap | null = null;
let inflight: Promise<PricingMap | null> | null = null;

const PER_MILLION = 1_000_000;

const toUnit = (perMillion: number | undefined): number =>
  perMillion && perMillion > 0 ? perMillion / PER_MILLION : 0;

const buildFromResponse = (all: any[]): PricingMap => {
  const map: PricingMap = {};
  for (const provider of all || []) {
    if (!provider?.id || !provider?.models) continue;
    const models: Record<string, ModelUnitPrice> = {};
    for (const [modelId, model] of Object.entries<any>(provider.models)) {
      const c = model?.cost;
      if (!c) continue;
      models[modelId] = {
        input: toUnit(c.input),
        output: toUnit(c.output),
        cacheRead: toUnit(c.cache_read),
        cacheWrite: toUnit(c.cache_write),
      };
    }
    map[provider.id] = models;
  }
  return map;
};

const loadPricing = async (client: OpencodeClient): Promise<PricingMap | null> => {
  try {
    const res = await client.provider.list();
    const all = (res as any)?.data?.all || (res as any)?.all || [];
    const map = buildFromResponse(all);
    const providerCount = Object.keys(map).length;
    const modelCount = Object.values(map).reduce((n, m) => n + Object.keys(m).length, 0);
    log.info(`Loaded pricing: ${providerCount} providers, ${modelCount} models`);
    return map;
  } catch (err) {
    log.error('Failed to load pricing from SDK:', err);
    return null;
  }
};

const ensurePricing = async (client: OpencodeClient): Promise<PricingMap | null> => {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = loadPricing(client).then((result) => {
    if (result) cache = result;
    inflight = null;
    return result;
  });
  return inflight;
};

export const getModelPricing = async (
  client: OpencodeClient | null,
  providerId: string,
  modelId: string,
): Promise<ModelUnitPrice | null> => {
  if (!client) return null;
  const map = await ensurePricing(client);
  if (!map) return null;
  return map[providerId]?.[modelId] || null;
};

// For tests / manual refresh.
export const clearPricingCache = (): void => {
  cache = null;
};
