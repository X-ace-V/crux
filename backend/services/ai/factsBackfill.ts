// services/ai/factsBackfill.ts
// One-shot per-user backfill for the new user_facts table.
//
// For existing users who have session gists but no facts yet (i.e. they were
// upgraded from the old markdown-profile personalization), this scans their
// existing sessions, runs the deep fact extractor over each transcript, and
// seeds the user_facts table. Guarded by a marker file so it runs exactly
// once per user.

import fs from 'fs';
import path from 'path';
import { getUserPaths } from '../../config.js';
import {
  getAllSessions,
  getSession,
  listActiveFacts,
  pinDatabase,
  unpinDatabase,
} from '../storage/database.js';
import { buildTranscript, selectCatchUpProvider } from './dailySummary.js';
import { extractFactsFromTranscript } from './factExtractor.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('FACTS_BACKFILL');

const MARKER_FILENAME = '.facts-backfilled';
const MAX_SESSIONS_TO_SCAN = 50;
const BACKFILL_DELAY_MS = 400;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const getMarkerPath = (username: string): string => {
  return path.join(getUserPaths(username).userDir, MARKER_FILENAME);
};

/**
 * Run the backfill for a single user if the marker is absent and they have
 * existing sessions but no facts yet. Safe to call on every startup tick —
 * the marker guarantees at-most-once execution.
 */
export const backfillFactsForUser = async (username: string): Promise<void> => {
  const markerPath = getMarkerPath(username);
  if (fs.existsSync(markerPath)) return;

  // Pin the connection for the entire backfill so an unrelated startup
  // cleanup pass (runBackgroundUserCatchUp) cannot close it mid-loop. The
  // unpin is in a finally so we never leak a pin on crash.
  await pinDatabase(username);
  try {
    // If the user already has facts, the new pipeline is working — just
    // write the marker to skip future ticks and return.
    const existingFacts = await listActiveFacts().catch(() => []);
    if (existingFacts.length > 0) {
      try { fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8'); } catch {}
      return;
    }

    const sessions = await getAllSessions().catch(() => []);
    if (sessions.length === 0) {
      try { fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8'); } catch {}
      return;
    }

    const { provider, model } = selectCatchUpProvider(username);
    const toScan = sessions.slice(0, MAX_SESSIONS_TO_SCAN);

    log.info(`Backfilling facts for ${username}: scanning ${toScan.length} session(s)`);

    let totalFactsCaptured = 0;
    let processed = 0;
    let failed = 0;

    for (const sessionMeta of toScan) {
      try {
        const full = await getSession(sessionMeta.id);
        if (!full) continue;

        const transcript = buildTranscript(full.messages);
        if (!transcript || transcript.length < 40) continue;

        const captured = await extractFactsFromTranscript(transcript, sessionMeta.id, username, provider, model);
        totalFactsCaptured += captured;
        processed += 1;
      } catch (error) {
        failed += 1;
        log.warn(`Backfill failed for session ${sessionMeta.id}:`, error);
      }

      if (processed + failed < toScan.length) {
        await delay(BACKFILL_DELAY_MS);
      }
    }

    log.info(`Backfill complete for ${username}: ${totalFactsCaptured} fact(s) from ${processed} session(s), ${failed} failed`);

    try {
      fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8');
    } catch (error) {
      log.warn(`Failed to write backfill marker for ${username}:`, error);
    }
  } finally {
    unpinDatabase(username);
  }
};
