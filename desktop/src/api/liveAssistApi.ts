// src/api/liveAssistApi.ts
// Thin wrappers around the new /api/live-assist/* REST endpoints.

import api from './axiosClient';

export interface LiveAssistPrefs {
  explicitProvider?: string;
  explicitModel?: string;
}

export const fetchLiveAssistPrefs = async (): Promise<LiveAssistPrefs> => {
  const { data } = await api.get('/live-assist/prefs');
  return data;
};

/**
 * Partial update — only fields you pass are persisted; others stay as-is on
 * the server.
 */
export const saveLiveAssistPrefs = async (prefs: Partial<LiveAssistPrefs>): Promise<void> => {
  await api.put('/live-assist/prefs', prefs);
};

export const clearLiveAssistPrefs = async (): Promise<void> => {
  await api.delete('/live-assist/prefs');
};

// ── Sessions (search modal + resume) ──

export interface LiveAssistSessionListing {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  firstUserPreview: string | null;
}

export interface LiveAssistMessageRow {
  id: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: string;
}

export const listLiveAssistSessions = async (): Promise<LiveAssistSessionListing[]> => {
  const { data } = await api.get('/live-assist/sessions');
  return data.sessions ?? [];
};

export const fetchLiveAssistSession = async (id: string): Promise<LiveAssistMessageRow[]> => {
  const { data } = await api.get(`/live-assist/sessions/${encodeURIComponent(id)}`);
  return data.messages ?? [];
};

export const deleteLiveAssistSession = async (id: string): Promise<void> => {
  await api.delete(`/live-assist/sessions/${encodeURIComponent(id)}`);
};

/**
 * Save or erase the per-session persona. Pass null or an empty string to
 * erase. Backend sanitizes and hard-caps at 3000 chars — responds 400 if the
 * sanitized value still exceeds the cap. Returns the canonical value.
 */
export const saveLiveAssistSessionPersona = async (
  id: string,
  persona: string | null,
): Promise<{ persona: string | null }> => {
  const { data } = await api.put(`/live-assist/sessions/${encodeURIComponent(id)}/persona`, {
    persona,
  });
  return { persona: data?.persona ?? null };
};
