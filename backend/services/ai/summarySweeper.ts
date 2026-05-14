// services/ai/summarySweeper.ts
// Periodic background sweep that summarizes idle sessions still flagged
// `needs_summary=1`. Without this, summaries (and therefore gists used by
// search_past_chats) only fired on hard stopSession events — which in normal
// interactive use almost never happen, so memory was effectively dormant.

import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR } from '../../config.js';
import {
  runWithUserDb,
  getIdleSessionsNeedingSummary,
  purgeExpiredMemory,
} from '../storage/database.js';
import { getActiveUsers } from '../storage/activeUsers.js';
import { generateSessionSummary, selectCatchUpProvider } from './dailySummary.js';
import { backfillFactsForUser } from './factsBackfill.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SUMMARY_SWEEPER');

// ── Tunables ──

const SWEEP_INTERVAL_MS = 60_000;
const IDLE_THRESHOLD_SECONDS = 120;
const MEMORY_TTL_DAYS = 30;
const TTL_CHECK_INTERVAL_MS = 24 * 3600 * 1000;
const USER_DATABASE_FILENAME = 'crux.db';

// ── State ──

let sweeperHandle: NodeJS.Timeout | null = null;
// Re-entrancy guard: a slow LLM call could outlive the next interval tick.
// Skipping the new tick is safer than running two sweeps in parallel against
// the same connections.
let sweepInProgress = false;

// ── Sweep core ──

const sweepUserSessions = async (username: string): Promise<number> => {
  let processedCount = 0;

  await runWithUserDb(username, async () => {
    // One-shot marker-guarded facts backfill for legacy users. The function
    // exits immediately if the marker file already exists, so this call is
    // free after the first successful run per user.
    await backfillFactsForUser(username).catch((error: unknown) => {
      log.warn(`Facts backfill failed for ${username}:`, error);
    });

    const idleSessions = await getIdleSessionsNeedingSummary(IDLE_THRESHOLD_SECONDS);
    if (idleSessions.length === 0) return;

    const actionableSessions = idleSessions.filter((session) => !!session.userId);
    if (actionableSessions.length === 0) {
      log.debug(`User ${username}: ${idleSessions.length} idle session(s) but none have userId, skipping`);
      return;
    }

    log.info(`User ${username}: sweeping ${actionableSessions.length} idle session(s)`);
    for (const session of actionableSessions) {
      const { provider, model } = selectCatchUpProvider(session.userId);
      try {
        await generateSessionSummary(session.id, provider, model, session.userId);
        processedCount += 1;
      } catch (error: unknown) {
        log.error(`Sweep failed for ${session.id}:`, error);
      }
    }
  });

  return processedCount;
};

const runOneSweep = async (): Promise<void> => {
  if (sweepInProgress) {
    log.debug('Previous sweep still running, skipping this tick');
    return;
  }
  sweepInProgress = true;

  try {
    if (!fs.existsSync(CRUX_DATA_DIR)) return;

    // Only sweep users who have authenticated this process. Filesystem dirs
    // for users who never logged in are skipped — no LLM calls, no DB writes,
    // no "Database not initialized for X" warnings from fire-and-forget chains.
    const activeUsernames = getActiveUsers();
    if (activeUsernames.length === 0) return;

    let totalProcessed = 0;
    for (const username of activeUsernames) {
      const userDatabasePath = path.join(CRUX_DATA_DIR, username, USER_DATABASE_FILENAME);
      if (!fs.existsSync(userDatabasePath)) continue;

      try {
        totalProcessed += await sweepUserSessions(username);
      } catch (error: unknown) {
        log.error(`Sweep error for user ${username}:`, error);
      }
    }

    if (totalProcessed > 0) {
      log.info(`Sweep tick complete: ${totalProcessed} session(s) summarized`);
    }
  } finally {
    sweepInProgress = false;
  }
};

// ── Memory TTL purge ──
// Runs once per day per user. Deletes gists, tags, and embeddings older than
// MEMORY_TTL_DAYS so the store doesn't accumulate stale noise.

let lastTtlPurge = 0;

const runTtlPurge = async (): Promise<void> => {
  const now = Date.now();
  if (now - lastTtlPurge < TTL_CHECK_INTERVAL_MS) return;
  lastTtlPurge = now;

  if (!fs.existsSync(CRUX_DATA_DIR)) return;

  const activeUsernames = getActiveUsers();
  if (activeUsernames.length === 0) return;

  for (const username of activeUsernames) {
    const userDatabasePath = path.join(CRUX_DATA_DIR, username, USER_DATABASE_FILENAME);
    if (!fs.existsSync(userDatabasePath)) continue;

    try {
      await runWithUserDb(username, async () => {
        const purged = await purgeExpiredMemory(MEMORY_TTL_DAYS);
        if (purged > 0) {
          log.info(`TTL purge for ${username}: deleted ${purged} gist(s) older than ${MEMORY_TTL_DAYS} days`);
        }
      });
    } catch (error: unknown) {
      log.error(`TTL purge error for ${username}:`, error);
    }
  }
};

// ── Lifecycle ──

export const startSummarySweeper = (): void => {
  if (sweeperHandle) {
    log.warn('Summary sweeper already running, ignoring duplicate start');
    return;
  }

  log.info(`Starting summary sweeper - every ${SWEEP_INTERVAL_MS / 1000}s, idle threshold ${IDLE_THRESHOLD_SECONDS}s, memory TTL ${MEMORY_TTL_DAYS}d`);
  sweeperHandle = setInterval(() => {
    runOneSweep().catch((error: unknown) => log.error('Sweep tick failed:', error));
    runTtlPurge().catch((error: unknown) => log.error('TTL purge failed:', error));
  }, SWEEP_INTERVAL_MS);

  // Kick off an immediate sweep so the dirty backlog doesn't have to wait the
  // full interval after boot. The startup catch-up handles the cold-start case
  // for inactive users; this covers anything that piled up since.
  runOneSweep().catch((error: unknown) => log.error('Initial sweep failed:', error));
  runTtlPurge().catch((error: unknown) => log.error('Initial TTL purge failed:', error));
};

export const stopSummarySweeper = (): void => {
  if (!sweeperHandle) return;
  clearInterval(sweeperHandle);
  sweeperHandle = null;
  log.info('Summary sweeper stopped');
};

// ── Manual trigger (used by the dev /api/dev/flush-summaries route) ──

/**
 * Run a single sweep immediately, ignoring the in-progress guard reset, and
 * report how many sessions were summarized. Intended for tests / dev only.
 */
export const triggerImmediateSweep = async (): Promise<void> => {
  await runOneSweep();
};
