// lib/dbHealth.ts
// Authoritative "is Postgres reachable right now" signal. We need an explicit
// probe because better-auth SWALLOWS connection errors — its getSession/sign-in
// return 200 + null (or a mangled body) instead of throwing, so the request
// path can't infer DB health from a caught error.
//
// Design is deliberately OPTIMISTIC: a real outage fails fast (connection
// refused / DNS), so we only declare "down" on an actual query rejection. A
// merely SLOW probe (Neon serverless cold start can take several seconds) must
// NOT be read as an outage — otherwise every cold start would falsely 503 logins
// and degrade signed-in users. So a slow probe keeps the last/optimistic verdict
// while the real result lands in the background for the next caller.

import { prisma } from './prisma.js';

const HEALTH_CACHE_MS = 5000;   // reuse a recent verdict instead of pinging per-request
const PROBE_WAIT_MS = 3000;     // how long a caller waits for a verdict before assuming up

// Default optimistic: assume reachable until a probe actually fails.
let lastVerdict: { ok: boolean; at: number } = { ok: true, at: 0 };
let inFlight: Promise<void> | null = null;

const runProbe = (): Promise<void> =>
  prisma.$queryRaw`SELECT 1`
    .then(() => { lastVerdict = { ok: true, at: Date.now() }; })
    .catch(() => { lastVerdict = { ok: false, at: Date.now() }; }) // connection error → genuinely down
    .finally(() => { inFlight = null; });

/**
 * True if Postgres is reachable. Returns a cached verdict within HEALTH_CACHE_MS;
 * otherwise probes, but never blocks a caller longer than PROBE_WAIT_MS — a
 * cold-start-slow probe yields the optimistic last verdict and resolves in the
 * background. Only a fast connection error flips the verdict to "down".
 */
export const isDbReachable = async (): Promise<boolean> => {
  if (Date.now() - lastVerdict.at < HEALTH_CACHE_MS) return lastVerdict.ok;
  if (!inFlight) inFlight = runProbe();
  return Promise.race([
    inFlight.then(() => lastVerdict.ok),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(lastVerdict.ok), PROBE_WAIT_MS)),
  ]);
};
