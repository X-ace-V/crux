// utils/corsOrigins.ts
// Parses CORS_ORIGIN, which accepts a single origin or a comma-separated list
// (e.g. "http://localhost:5174,https://analytics.crux.org.in"). One backend
// often needs to serve a dev dashboard and a deployed dashboard at the same
// time. Several callers want a single URL (callbackURL, frontend redirect,
// checkout return URL) — they get the first entry. Origin-allow-list callers
// (CORS, better-auth trustedOrigins) get the full parsed array.

const DEFAULT_ORIGIN = 'http://localhost:5173';

export const getCorsOrigins = (): string[] => {
  const raw = process.env.CORS_ORIGIN || DEFAULT_ORIGIN;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
};

export const getPrimaryCorsOrigin = (): string => {
  return getCorsOrigins()[0] || DEFAULT_ORIGIN;
};
