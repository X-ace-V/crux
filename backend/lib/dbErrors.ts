// lib/dbErrors.ts
// Distinguishes "Postgres is unreachable" from ordinary application errors so
// the request path can degrade gracefully (serve a clean 503 / fall back to a
// stateless token) instead of leaking a raw 500 when Neon blips or is down.

// User-facing copy for any DB-outage response. Deliberately generic — it never
// names the database or internal cause, matching how large products phrase a
// transient backend failure.
export const SERVICE_UNAVAILABLE_MESSAGE =
  "We're having trouble completing your request right now. Please try again in a few moments.";

// Machine-readable code the frontend keys off to tell a transient outage apart
// from a genuine 401/403 (so it shows a retry notice instead of bouncing a
// signed-in user to the login screen).
export const SERVICE_UNAVAILABLE_CODE = 'SERVICE_UNAVAILABLE';

// Prisma connection/initialization error codes that mean "can't talk to Postgres":
//   P1001 server unreachable · P1002 connect timeout · P1008 operation timeout
//   P1017 server closed the connection
const CONNECTIVITY_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017']);

// Driver-adapter (Neon/undici) and socket-level failures surface as plain
// Error messages rather than Prisma codes, so we also match on text.
const CONNECTIVITY_MESSAGE_PATTERN =
  /can't reach database server|can not reach database|connection (?:refused|timed out|terminated|reset|closed)|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|socket hang up|timeout exceeded|too many connections|server closed the connection|terminating connection/i;

/** True when `err` indicates Postgres is unreachable, not an application bug. */
export const isDbConnectivityError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;

  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && CONNECTIVITY_PRISMA_CODES.has(code)) return true;

  // PrismaClientInitializationError never even establishes a connection.
  const name = (err as { name?: unknown }).name;
  if (name === 'PrismaClientInitializationError') return true;

  const message = (err as { message?: unknown }).message;
  if (typeof message === 'string' && CONNECTIVITY_MESSAGE_PATTERN.test(message)) return true;

  // Unwrap one level of cause — driver errors are often nested.
  const cause = (err as { cause?: unknown }).cause;
  if (cause && cause !== err) return isDbConnectivityError(cause);

  return false;
};
