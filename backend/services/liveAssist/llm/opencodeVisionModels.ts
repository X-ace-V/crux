// services/liveAssist/llm/opencodeVisionModels.ts
// Live Assist only runs VISION-capable models (it attaches screen frames). The
// opencode Zen/Go catalog is dynamic, so we can't hardcode its vision models —
// we read them from the per-user catalog cache that routes/models.ts persists
// (it stores per-model `caps`, with vision derived from the live
// capabilities.input.image flag). One opencode account key powers Zen + Go and
// the FREE cost-0 models work keyless, so the free subset needs no key at all.

import path from 'path';
import { safeReadJSON } from '../../storage/storage.js';
import { getUserPaths } from '../../../config.js';

type Caps = { vision?: boolean };
type Catalog = Record<string, { models: string[]; free: string[]; caps?: Record<string, Caps> }>;

// Known free + vision opencode model — the floor used when the catalog cache is
// cold (no warm fetch yet). Verified keyless + vision against the live Zen
// catalog. Keeps free Live Assist working with zero setup before the cache fills.
export const OPENCODE_FREE_VISION_DEFAULT = 'mimo-v2.6-flash-free';

export interface OpencodeVisionModels {
  /** All vision-capable opencode model ids (free + Zen + Go). */
  all: string[];
  /** The vision-capable FREE (keyless) subset. */
  free: string[];
}

const catalogPath = (username: string): string =>
  path.join(getUserPaths(username).userDir, 'opencode-catalog.json');

/**
 * Vision-capable opencode models for a user, split into the full set and the
 * keyless-free subset. Falls back to the known free vision model when the cache
 * is empty so free Live Assist is always reachable.
 */
export const getOpencodeVisionModels = (username?: string): OpencodeVisionModels => {
  const fallback: OpencodeVisionModels = {
    all: [OPENCODE_FREE_VISION_DEFAULT],
    free: [OPENCODE_FREE_VISION_DEFAULT],
  };
  if (!username) return fallback;

  const cat = safeReadJSON<Catalog | null>(catalogPath(username), null);
  if (!cat) return fallback;

  const all: string[] = [];
  const free: string[] = [];
  for (const pid of ['opencode', 'opencode-go'] as const) {
    const entry = cat[pid];
    if (!entry) continue;
    const freeSet = new Set(entry.free ?? []);
    for (const m of entry.models ?? []) {
      if (entry.caps?.[m]?.vision) {
        all.push(m);
        if (freeSet.has(m)) free.push(m);
      }
    }
  }

  if (all.length === 0) return fallback;
  if (free.length === 0) free.push(OPENCODE_FREE_VISION_DEFAULT);
  return { all, free };
};

/** True if `model` is a vision-capable opencode model for this user. */
export const isOpencodeVisionModel = (username: string | undefined, model: string): boolean =>
  getOpencodeVisionModels(username).all.includes(model);

/** The default free + vision opencode model for keyless Live Assist. */
export const defaultOpencodeFreeVisionModel = (username?: string): string =>
  getOpencodeVisionModels(username).free[0] ?? OPENCODE_FREE_VISION_DEFAULT;
