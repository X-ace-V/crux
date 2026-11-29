// utils/corsOrigins.ts
// Parses CORS_ORIGIN, which accepts a single origin or a comma-separated list
// (e.g. "http://localhost:5173,http://localhost:5174"). Origin-allow-list callers (CORS, better-auth trustedOrigins) get the
// full parsed array.

const DEFAULT_ORIGIN = 'http://localhost:5173';

export const getCorsOrigins = (): string[] => {
  const raw = process.env.CORS_ORIGIN || DEFAULT_ORIGIN;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
};

// Kept for back-compat with callers that explicitly want the CORS-list
// primary (rare — most "primary origin" use cases are actually frontend URL).
export const getPrimaryCorsOrigin = (): string => {
  return getCorsOrigins()[0] || DEFAULT_ORIGIN;
};
