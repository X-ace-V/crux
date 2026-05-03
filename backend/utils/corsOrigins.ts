// utils/corsOrigins.ts
// Parses CORS_ORIGIN, which accepts a single origin or a comma-separated list
// (e.g. "http://localhost:5174,https://analytics.crux.org.in"). One backend
// often needs to serve a dev dashboard and a deployed dashboard at the same
// time. Origin-allow-list callers (CORS, better-auth trustedOrigins) get the
// full parsed array.

const DEFAULT_ORIGIN = 'http://localhost:5173';

export const getCorsOrigins = (): string[] => {
  const raw = process.env.CORS_ORIGIN || DEFAULT_ORIGIN;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
};

// analytics.crux.org.in is a standalone records-only dashboard — it
// shares CORS_ORIGIN with the app for fetch access but must never be a
// redirect destination. Without this filter, a CORS_ORIGIN list that
// happens to put it first (or a missing FRONTEND_URL) silently dumps
// every post-auth user on the analytics login.
const isAnalyticsHost = (origin: string): boolean => {
  try {
    return /^analytics\./i.test(new URL(origin).hostname);
  } catch {
    return false;
  }
};

// Where users land after an action that redirects them to the frontend
// (OAuth success/error pages, email verification, checkout return, social
// callback URL). Prefers explicit FRONTEND_URL because the CORS allow-list
// can contain multiple origins and the ordering inside it is a CORS detail
// — leaking it into redirect destinations means users land wherever happens
// to be first in the list. Falls back to the first non-analytics CORS entry
// as a sane default for single-origin deployments and dev. Refuses an
// analytics host even when it's set as FRONTEND_URL — that's never the
// right user-facing destination.
export const getFrontendBaseUrl = (): string => {
  const explicit = process.env.FRONTEND_URL;
  if (explicit && !isAnalyticsHost(explicit)) return explicit;
  const firstAppOrigin = getCorsOrigins().find((origin) => !isAnalyticsHost(origin));
  return firstAppOrigin || DEFAULT_ORIGIN;
};

// Kept for back-compat with callers that explicitly want the CORS-list
// primary (rare — most "primary origin" use cases are actually frontend URL).
export const getPrimaryCorsOrigin = (): string => {
  return getCorsOrigins()[0] || DEFAULT_ORIGIN;
};
