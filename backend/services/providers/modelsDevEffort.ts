// services/providers/modelsDevEffort.ts
// Recovers per-model reasoning-effort levels from the models.dev catalog that
// the opencode binary caches on disk. The live /config/providers response only
// exposes a `reasoning` boolean — the effort enum (reasoning_options) lives ONLY
// in this file, so dynamic providers (opencode Zen/Go, GitHub Copilot) need it to
// drive the picker's effort selector. opencode is spawned with our own env (no
// HOME/XDG_CACHE override), so it writes the catalog to the same path we read.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MODELS_DEV');

const catalogPath = (): string =>
  path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'opencode', 'models.json');

type EffortByModel = Record<string, string[]>;     // modelId → effort values
type EffortByProvider = Record<string, EffortByModel>;

// Keyed on mtime so the ~2MB catalog is parsed once and re-read only when opencode
// refreshes it on disk.
let cache: { mtimeMs: number; data: EffortByProvider } | null = null;

const parseEffort = (catalog: Record<string, any>): EffortByProvider => {
  const out: EffortByProvider = {};
  for (const [providerId, provider] of Object.entries(catalog ?? {})) {
    const models = provider?.models;
    if (!models) continue;
    const byModel: EffortByModel = {};
    for (const [modelId, model] of Object.entries<any>(models)) {
      const effort = (model?.reasoning_options ?? []).find((opt: any) => opt?.type === 'effort')?.values;
      if (Array.isArray(effort) && effort.length) byModel[modelId] = effort;
    }
    if (Object.keys(byModel).length) out[providerId] = byModel;
  }
  return out;
};

// Returns {} when the catalog is absent (fresh install before opencode's first
// models.dev fetch) — the picker simply shows no effort selector until it lands.
const load = (): EffortByProvider => {
  try {
    const stat = fs.statSync(catalogPath());
    if (cache && cache.mtimeMs === stat.mtimeMs) return cache.data;
    const data = parseEffort(JSON.parse(fs.readFileSync(catalogPath(), 'utf8')));
    cache = { mtimeMs: stat.mtimeMs, data };
    return data;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      log.warn(`Could not read models.dev catalog: ${(err as Error)?.message || err}`);
    }
    return {};
  }
};

// Effort levels for the given provider's models, keyed by model id — only models
// that actually expose an effort enum are present.
export const getProviderEffortLevels = (providerId: string, modelIds: string[]): EffortByModel => {
  const byModel = load()[providerId];
  if (!byModel) return {};
  const out: EffortByModel = {};
  for (const id of modelIds) {
    if (byModel[id]) out[id] = byModel[id];
  }
  return out;
};
