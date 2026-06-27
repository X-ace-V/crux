// services/providers/opencodeCatalog.ts
// Reads the models.dev provider catalog that the opencode binary caches on disk
// (~/.cache/opencode/models.json, ~2MB) — the authoritative list of EVERY provider
// opencode can route to: id, display name, and the env var its API key maps to.
// We surface it so users can connect any provider, not just the built-in featured
// set. opencode runs with our own env (no HOME/XDG override), so it writes the
// catalog to the same path we read here.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('OPENCODE_CATALOG');

export interface CatalogProvider {
  id: string;
  name: string;
  /** Env var name(s) the provider's API key maps to (e.g. ['COHERE_API_KEY']). */
  env: string[];
  /** Model ids the provider exposes (the keys of its `models` map). */
  modelIds: string[];
}

const catalogPath = (): string =>
  path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'opencode', 'models.json');

// Keyed on mtime so the ~2MB catalog is parsed once and re-read only when opencode
// refreshes it on disk.
let cache: { mtimeMs: number; byId: Map<string, CatalogProvider> } | null = null;

const load = (): Map<string, CatalogProvider> => {
  try {
    const stat = fs.statSync(catalogPath());
    if (cache && cache.mtimeMs === stat.mtimeMs) return cache.byId;
    const raw = JSON.parse(fs.readFileSync(catalogPath(), 'utf8')) as Record<string, unknown>;
    const byId = new Map<string, CatalogProvider>();
    for (const [id, entry] of Object.entries(raw ?? {})) {
      if (!id || typeof entry !== 'object' || entry === null) continue;
      const provider = entry as { name?: unknown; env?: unknown; models?: unknown };
      byId.set(id, {
        id,
        name: typeof provider.name === 'string' && provider.name ? provider.name : id,
        env: Array.isArray(provider.env) ? provider.env.filter((e): e is string => typeof e === 'string') : [],
        modelIds: provider.models && typeof provider.models === 'object' ? Object.keys(provider.models as object) : [],
      });
    }
    cache = { mtimeMs: stat.mtimeMs, byId };
    return byId;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      log.warn(`Could not read opencode catalog: ${(err as Error)?.message || err}`);
    }
    return new Map();
  }
};

/** Every provider opencode knows about, sorted by display name. */
export const listCatalogProviders = (): CatalogProvider[] =>
  [...load().values()].sort((a, b) => a.name.localeCompare(b.name));

export const getCatalogProvider = (id: string): CatalogProvider | null => load().get(id) ?? null;

/** True if the id is a provider opencode can route to. */
export const isCatalogProvider = (id: string): boolean => load().has(id);

/** The env var an arbitrary provider's API key should be injected as. */
export const catalogEnvVar = (id: string): string | null => load().get(id)?.env[0] ?? null;

/** Model ids a provider exposes — used to populate the chat model picker for
 *  long-tail providers connected via the catalog. */
export const getCatalogModelIds = (id: string): string[] => load().get(id)?.modelIds ?? [];
