// services/liveAssist/userPrefs.ts
// Per-user persistent state for live-assist. Right now just the explicit
// (provider, model) override the user picked from the live-assist-filtered
// model menu. Lives at <userData>/<user>/live-assist.json.
//
// Reuses the existing safeReadJSON / safeWriteJSON helpers + the same 10s
// in-memory cache pattern as services/storage/apiKeys.ts so resolveProvider()
// can be called on every trigger without touching disk.

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LIVE-ASSIST-PREFS');

export interface LiveAssistUserPrefs {
  /** Provider id chosen from the live-assist-filtered menu, or undefined if "use default". */
  explicitProvider?: string;
  /** Model id within that provider; undefined falls back to LIVE_ASSIST_DEFAULT_MODEL. */
  explicitModel?: string;
  /**
   * Tri-state STT preference:
   *   undefined → "auto" — use Deepgram if its key is present, else Whisper
   *   true      → use Deepgram (will still fall back to Whisper if key missing)
   *   false     → user explicitly disabled Deepgram, force Whisper
   */
  useDeepgram?: boolean;
  savedAt?: string;
}

const CACHE_TTL_MS = 10_000;
const cache = new Map<string, { data: LiveAssistUserPrefs; expiresAt: number }>();

const pathFor = (userId: string): string => {
  if (!userId) throw new Error('userId is required');
  return getUserPaths(userId).liveAssistPrefsPath;
};

export const readUserLiveAssistPrefs = (userId: string): LiveAssistUserPrefs | null => {
  if (!userId) return null;
  const cached = cache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const data = safeReadJSON<LiveAssistUserPrefs>(pathFor(userId), {});
  cache.set(userId, { data, expiresAt: Date.now() + CACHE_TTL_MS });
  return data;
};

export const writeUserLiveAssistPrefs = (
  userId: string,
  prefs: LiveAssistUserPrefs,
): void => {
  if (!userId) throw new Error('userId is required');
  // Merge with existing so partial updates (e.g., setting only useDeepgram)
  // don't blow away the explicit provider/model pick and vice versa.
  const existing = readUserLiveAssistPrefs(userId) ?? {};
  const next: LiveAssistUserPrefs = {
    ...existing,
    ...prefs,
    savedAt: new Date().toISOString(),
  };
  safeWriteJSON(pathFor(userId), next);
  cache.delete(userId);
  log.info(`Saved live-assist prefs for ${userId}: provider=${next.explicitProvider ?? '(auto)'} model=${next.explicitModel ?? '(default)'} useDeepgram=${next.useDeepgram ?? '(auto)'}`);
};

export const clearUserLiveAssistPrefs = (userId: string): void => {
  if (!userId) return;
  safeWriteJSON(pathFor(userId), {});
  cache.delete(userId);
  log.info(`Cleared live-assist prefs for ${userId}`);
};
