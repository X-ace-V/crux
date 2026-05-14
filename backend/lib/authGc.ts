// lib/authGc.ts
// Sweeps expired rows from the Session and Verification tables. Better-auth
// doesn't GC these on its own — Session rows pile up every time a user signs
// in without logging out first, and Verification rows linger whenever a user
// abandons signup or forgot-password mid-flow.
//
// Runs once shortly after boot (so startup isn't blocked) and then every 24h.

import { prisma } from './prisma.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH-GC');

const STARTUP_DELAY_MS = 60_000;
const INTERVAL_MS = 24 * 60 * 60 * 1000;

let startupTimer: NodeJS.Timeout | null = null;
let intervalTimer: NodeJS.Timeout | null = null;
let sweepInFlight = false;

const sweep = async (): Promise<void> => {
  // Overlap guard — a sweep taking longer than INTERVAL_MS is pathological, but
  // if it ever happens we'd rather skip than stack concurrent DELETEs
  if (sweepInFlight) return;
  sweepInFlight = true;
  try {
    const now = new Date();
    const [sessions, verifications] = await Promise.all([
      prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.verification.deleteMany({ where: { expiresAt: { lt: now } } }),
    ]);
    if (sessions.count || verifications.count) {
      log.info(`Swept ${sessions.count} expired session(s), ${verifications.count} expired verification(s)`);
    }
  } catch (err) {
    // Transient Neon hiccups shouldn't kill the process — the next tick will retry
    log.error('Sweep failed:', err);
  } finally {
    sweepInFlight = false;
  }
};

export const startAuthGc = (): void => {
  log.debug(`Scheduled - first sweep in ${STARTUP_DELAY_MS / 1000}s, then every ${INTERVAL_MS / 3_600_000}h`);
  startupTimer = setTimeout(() => {
    void sweep();
    intervalTimer = setInterval(() => void sweep(), INTERVAL_MS);
    intervalTimer.unref();  // don't hold the event loop open during shutdown
  }, STARTUP_DELAY_MS);
  startupTimer.unref();
};

export const stopAuthGc = (): void => {
  if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
  if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
};
