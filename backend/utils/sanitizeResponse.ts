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

// Explicit allowlist of the fields the client actually needs. Prevents any
// sensitive column later added to the User model from auto-leaking through
// /api/auth/me and the sign-in/sign-up responses. Covers both shapes passed
// here: the full better-auth User row and the middleware `authUser` (which in
// DB-degraded mode carries only { id, slug, paid }). Undefined fields are
// dropped by JSON serialization, so listing the union is safe.
export const sanitizeUser = (user: any) => {
  if (!user || typeof user !== 'object') return user;
  const {
    id,
    email,
    emailVerified,
    name,
    slug,
    image,
    createdAt,
    updatedAt,
    paidAt,
    paid,
  } = user;
  return {
    id,
    email,
    emailVerified,
    name,
    slug,
    image,
    createdAt,
    updatedAt,
    paidAt,
    paid,
  };
};

// Strips token, ipAddress, userAgent — privacy-sensitive fields
export const sanitizeAuthSession = (session: any) => {
  if (!session) return session;
  const { token, ipAddress, userAgent, ...safe } = session;
  return safe;
};
