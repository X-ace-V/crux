// services/ai/memoryForget.ts
// Cascade-delete functions for the MEMORY layer only.
// Three scopes: single session, by tag, full user wipe (with time buffer).
//
// SAFETY INVARIANT: These functions ONLY touch derived memory tables:
//   - session_gists, session_tags, gist_embeddings (sqlite)
//   - user_facts (sqlite — atomic personalization)
//   - daily-summaries/*.md (filesystem — narrative log)
//
// They NEVER touch core data tables:
//   - sessions, messages, message_parts
//
// The user's conversation history is sacred and unaffected by memory operations.

import fs from 'fs';
import path from 'path';
import {
  deleteSessionGist,
  deleteSessionTags,
  deleteGistEmbedding,
  getSessionIdsByTag,
  getRecentGistSessionIds,
  deleteGistsExcept,
  deleteTagsExcept,
  deleteEmbeddingsExcept,
  deleteAllGists,
  deleteAllTags,
  deleteAllEmbeddings,
  deleteFactsBySession,
  deleteAllUserFacts,
} from '../storage/database.js';
import { resolveSummariesDir } from './dailySummary.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEMORY_FORGET');

// ── Configuration ──

const FORGET_BUFFER_HOURS = 24;
const SESSION_ID_PREVIEW_LENGTH = 8;

// ── Daily-summary markdown cleanup ──

// The daily-summary .md files contain session bullets like:
//   - **Title** (`abcd1234…`)
// We remove lines that reference the forgotten session ID so the narrative
// log doesn't re-surface deleted context.
const removeSessionFromDailySummaries = (sessionId: string, username: string): void => {
  const summariesDir = resolveSummariesDir(username);
  if (!fs.existsSync(summariesDir)) return;

  const shortId = sessionId.slice(0, SESSION_ID_PREVIEW_LENGTH);
  const files = fs.readdirSync(summariesDir).filter((f) => f.endsWith('.md'));

  for (const file of files) {
    const filePath = path.join(summariesDir, file);
    const original = fs.readFileSync(filePath, 'utf-8');

    const filtered = original
      .split('\n')
      .filter((line) => !line.includes(shortId))
      .join('\n');

    if (filtered !== original) {
      fs.writeFileSync(filePath, filtered, 'utf-8');
      log.debug(`Cleaned ${file} for session ${shortId}`);
    }
  }
};

// ── Public API ──

/**
 * Forget a single session's memory. Removes gist, tags, embedding, any facts
 * sourced from that session, and cleans daily-summary references.
 */
export const forgetSession = async (sessionId: string, username: string): Promise<boolean> => {
  const deleted = await deleteSessionGist(sessionId);
  if (!deleted) {
    log.debug(`No gist found for session ${sessionId}, nothing to forget`);
    return false;
  }

  await deleteSessionTags(sessionId);
  await deleteGistEmbedding(sessionId);
  const factsDeleted = await deleteFactsBySession(sessionId);
  removeSessionFromDailySummaries(sessionId, username);

  log.info(`Forgot session ${sessionId} (${factsDeleted} fact(s) removed)`);
  return true;
};

/**
 * Forget all sessions tagged with `tag`. Returns the number of sessions affected.
 */
export const forgetByTag = async (tag: string, username: string): Promise<number> => {
  const normalizedTag = tag.trim().toLowerCase();
  const sessionIds = await getSessionIdsByTag(normalizedTag);
  if (sessionIds.length === 0) {
    log.debug(`No sessions found with tag "${normalizedTag}"`);
    return 0;
  }

  let totalFactsDeleted = 0;
  for (const sessionId of sessionIds) {
    await deleteSessionGist(sessionId);
    await deleteSessionTags(sessionId);
    await deleteGistEmbedding(sessionId);
    totalFactsDeleted += await deleteFactsBySession(sessionId);
    removeSessionFromDailySummaries(sessionId, username);
  }

  log.info(`Forgot ${sessionIds.length} session(s) tagged "${normalizedTag}" (${totalFactsDeleted} fact(s) removed)`);
  return sessionIds.length;
};

/**
 * Forget ALL user memory except sessions created within the last FORGET_BUFFER_HOURS.
 * Returns the number of gists deleted. User facts are ALWAYS wiped fully —
 * they're not sessioned the way gists are.
 */
export const forgetAllUserMemory = async (username: string): Promise<{ deleted: number; buffered: number }> => {
  const recentIds = await getRecentGistSessionIds(FORGET_BUFFER_HOURS);

  let deleted: number;
  if (recentIds.size > 0) {
    deleted = await deleteGistsExcept(recentIds);
    await deleteTagsExcept(recentIds);
    await deleteEmbeddingsExcept(recentIds);
    log.info(`Forgot all memory except ${recentIds.size} recent session(s) within ${FORGET_BUFFER_HOURS}h buffer`);
  } else {
    deleted = await deleteAllGists();
    await deleteAllTags();
    await deleteAllEmbeddings();
    log.info(`Forgot all user memory (${deleted} gists)`);
  }

  const factsDeleted = await deleteAllUserFacts();
  log.info(`Wiped ${factsDeleted} user fact(s)`);

  // Wipe all daily-summary files (the buffered sessions will be re-summarized
  // on their next sweep tick if needed, since needsSummary may still be set).
  const summariesDir = resolveSummariesDir(username);
  if (fs.existsSync(summariesDir)) {
    const files = fs.readdirSync(summariesDir).filter((f) => f.endsWith('.md'));
    for (const file of files) {
      fs.unlinkSync(path.join(summariesDir, file));
    }
    log.debug(`Deleted ${files.length} daily-summary file(s)`);
  }

  return { deleted, buffered: recentIds.size };
};
