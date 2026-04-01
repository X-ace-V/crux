// utils/sanitizeResponse.ts
// Strips internal/sensitive fields from API responses before sending to clients.

import type { ChatSession } from '../services/storage/database.js';

// Strips internal IDs and paths, adds isSandbox boolean
export const sanitizeSession = (session: ChatSession) => {
  const {
    opencodeSessionId,
    opencodeProjectId,
    sandboxPath,
    needsSummary,
    userId,
    ...safe
  } = session as any;

  return {
    ...safe,
    isSandbox: !!sandboxPath || safe.mode === 'sandbox',
  };
};

export const sanitizeUser = (user: any) => {
  if (!user) return user;
  const { emailVerified, ...safe } = user;
  return safe;
};

// Strips token, ipAddress, userAgent — privacy-sensitive fields
export const sanitizeAuthSession = (session: any) => {
  if (!session) return session;
  const { token, ipAddress, userAgent, ...safe } = session;
  return safe;
};
