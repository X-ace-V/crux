// utils/sanitizeResponse.ts
// Strips internal/sensitive fields from API responses before sending to clients.

import type { ChatSession } from '../services/storage/database.js';

/**
 * Sanitize a session object for API response.
 * Strips: opencodeSessionId, opencodeProjectId, sandboxPath, needsSummary, userId
 * Adds: isSandbox boolean
 */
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

/**
 * Sanitize the Better Auth user object.
 * Strips: emailVerified (internal flag)
 */
export const sanitizeUser = (user: any) => {
  if (!user) return user;
  const { emailVerified, ...safe } = user;
  return safe;
};

/**
 * Sanitize the Better Auth session object.
 * Strips: token, ipAddress, userAgent (sensitive/privacy data)
 */
export const sanitizeAuthSession = (session: any) => {
  if (!session) return session;
  const { token, ipAddress, userAgent, ...safe } = session;
  return safe;
};
