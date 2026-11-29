// utils/sanitizeResponse.ts
// Strips internal/sensitive fields from API responses before sending to clients.

import type { ChatSession } from '../types/storage.js';

// Strips internal IDs and paths, adds isSandbox boolean
export const sanitizeSession = (session: ChatSession) => {
  const {
    opencodeSessionId,
    opencodeProjectId,
    sandboxPath,
    userId,
    ...safe
  } = session as any;

  return {
    ...safe,
    isSandbox: !!sandboxPath || safe.mode === 'sandbox',
  };
};
