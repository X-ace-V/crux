// services/usage/contextUsage.ts
//
// Process-level map of the latest context-window usage per session. Set on
// each assistant-turn completion (messageHandlers) and read back when a
// session is loaded (getSessionRoute) so the meter survives window/tab
// switches without any polling endpoint. The map outlives SessionState
// (so it survives resume) and is shared across all windows on one backend.

import type { ContextUsagePayload } from '../../state.js';

const lastContextUsage = new Map<string, ContextUsagePayload>();

export const setLastContextUsage = (sessionId: string, payload: ContextUsagePayload): void => {
  lastContextUsage.set(sessionId, payload);
};

export const getLastContextUsage = (sessionId: string): ContextUsagePayload | null => {
  return lastContextUsage.get(sessionId) || null;
};

export const clearLastContextUsage = (sessionId: string): void => {
  lastContextUsage.delete(sessionId);
};
