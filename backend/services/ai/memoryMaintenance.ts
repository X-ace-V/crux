// services/ai/memoryMaintenance.ts
// Periodic background maintenance for the gist/embedding recall memory: a
// once-per-day TTL purge that deletes gists, tags, and embeddings older than
// MEMORY_TTL_DAYS so the store doesn't accumulate stale noise. Runs per active
// user. (Formerly bundled with the daily-summary sweeper, which has been removed.)

import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR } from '../../config.js';
import { runWithUserDb, purgeExpiredMemory } from '../storage/database.js';
import { getActiveUsers } from '../storage/activeUsers.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEMORY_MAINTENANCE');

// ── Tunables ──

const TICK_INTERVAL_MS = 3600_000; // hourly tick; the TTL gate below caps real work to once/day
const MEMORY_TTL_DAYS = 30;
const TTL_CHECK_INTERVAL_MS = 24 * 3600 * 1000;
const USER_DATABASE_FILENAME = 'crux.db';

// ── State ──

let maintenanceHandle: NodeJS.Timeout | null = null;
let lastTtlPurge = 0;

// ── Memory TTL purge ──
// Runs once per day per user. Deletes gists, tags, and embeddings older than
// MEMORY_TTL_DAYS so the store doesn't accumulate stale noise.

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

export const startMemoryMaintenance = (): void => {
  if (maintenanceHandle) {
    log.warn('Memory maintenance already running, ignoring duplicate start');
    return;
  }

  log.info(`Starting memory maintenance - tick every ${TICK_INTERVAL_MS / 1000}s, memory TTL ${MEMORY_TTL_DAYS}d`);
  maintenanceHandle = setInterval(() => {
    runTtlPurge().catch((error: unknown) => log.error('TTL purge failed:', error));
  }, TICK_INTERVAL_MS);

  // Run once on boot so a long-idle install purges promptly.
  runTtlPurge().catch((error: unknown) => log.error('Initial TTL purge failed:', error));
};

export const stopMemoryMaintenance = (): void => {
  if (!maintenanceHandle) return;
  clearInterval(maintenanceHandle);
  maintenanceHandle = null;
  log.info('Memory maintenance stopped');
};
