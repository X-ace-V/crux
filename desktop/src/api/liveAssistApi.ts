// src/api/liveAssistApi.ts
// Thin wrappers around the new /api/live-assist/* REST endpoints.

import api from './axiosClient';

export interface LiveAssistPrefs {
  explicitProvider?: string;
  explicitModel?: string;
  /**
   * Tri-state: undefined = "auto" (use Deepgram if key present),
   *            true     = force on (still falls back to Whisper if no key),
   *            false    = force off (always Whisper).
   */
  useDeepgram?: boolean;
}

export const fetchLiveAssistPrefs = async (): Promise<LiveAssistPrefs> => {
  const { data } = await api.get('/live-assist/prefs');
  return data;
};

/**
 * Partial update — only fields you pass are persisted; others stay as-is on
 * the server. Pass `useDeepgram: null` to clear the explicit choice and go
 * back to auto.
 */
export const saveLiveAssistPrefs = async (prefs: Partial<LiveAssistPrefs> & {
  useDeepgram?: boolean | null;
}): Promise<void> => {
  await api.put('/live-assist/prefs', prefs);
};

export const clearLiveAssistPrefs = async (): Promise<void> => {
  await api.delete('/live-assist/prefs');
};
