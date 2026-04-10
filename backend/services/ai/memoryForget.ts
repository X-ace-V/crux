// services/ai/memoryForget.ts
// Cascade-delete functions for the MEMORY layer only.
// Three scopes: single session, by tag, full user wipe (with time buffer).
// After any deletion, profiles are regenerated from remaining data.
//
// SAFETY INVARIANT: These functions ONLY touch derived memory tables:
//   - session_gists, session_tags, gist_embeddings (sqlite)
//   - daily-summaries/*.md, profiles/*.md (filesystem)
//
// They NEVER touch core data tables:
//   - sessions, messages, message_parts
//
// The user's conversation history is sacred and unaffected by memory operations.
// This matches ChatGPT/Anthropic's model where memories are independent of
// conversations — deleting memory does not delete chats, and vice versa.

import fs from 'fs';
import path from 'path';
import { getUserPaths } from '../../config.js';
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
} from '../storage/database.js';
import { resolveSummariesDir, parseMdFile } from './dailySummary.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEMORY_FORGET');

// ── Configuration ──

const FORGET_BUFFER_HOURS = 24;
const SESSION_ID_PREVIEW_LENGTH = 8;

// ── Daily-summary markdown cleanup ──

// The daily-summary .md files contain session bullets like:
//   - **Title** (`abcd1234…`)
// We remove lines that reference the forgotten session ID so the profile
// regenerator doesn't re-absorb deleted context.
const removeSessionFromDailySummaries = (sessionId: string, username: string): void => {
  const summariesDir = resolveSummariesDir(username);
  if (!fs.existsSync(summariesDir)) return;

  const shortId = sessionId.slice(0, SESSION_ID_PREVIEW_LENGTH);
  const files = fs.readdirSync(summariesDir).filter((f) => f.endsWith('.md'));

  for (const file of files) {
    const filePath = path.join(summariesDir, file);
    const original = fs.readFileSync(filePath, 'utf-8');

    // Remove any line referencing this session's short ID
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

// ── Profile regeneration trigger ──

const triggerProfileRegeneration = (username: string): void => {
  import('./personalization.js').then((mod) => {
    mod.checkAndGeneratePersonalization(undefined, undefined, username).catch((error: unknown) => {
      log.error('Profile regeneration after forget failed:', error);
    });
  });
};

// Profiles are derived entirely from daily summaries. After we delete summaries,
// the existing profiles contain stale data. The safest action is to delete the
// profile files so the next personalization run rebuilds them from scratch.
const deleteStaleProfiles = (username: string): void => {
  const { workstyleProfilePath, personalContentsProfilePath } = getUserPaths(username);
  for (const profilePath of [workstyleProfilePath, personalContentsProfilePath]) {
    if (fs.existsSync(profilePath)) {
      fs.unlinkSync(profilePath);
      log.debug(`Deleted stale profile: ${profilePath}`);
    }
  }
};

// ── Public API ──

/**
 * Forget a single session's memory. Removes gist, tags, embedding, and cleans
 * daily-summary references. Triggers profile regeneration.
 */
export const forgetSession = async (sessionId: string, username: string): Promise<boolean> => {
  const deleted = await deleteSessionGist(sessionId);
  if (!deleted) {
    log.debug(`No gist found for session ${sessionId}, nothing to forget`);
    return false;
  }

  await deleteSessionTags(sessionId);
  await deleteGistEmbedding(sessionId);
  removeSessionFromDailySummaries(sessionId, username);

  log.info(`Forgot session ${sessionId}`);
  deleteStaleProfiles(username);
  triggerProfileRegeneration(username);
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

  for (const sessionId of sessionIds) {
    await deleteSessionGist(sessionId);
    await deleteSessionTags(sessionId);
    await deleteGistEmbedding(sessionId);
    removeSessionFromDailySummaries(sessionId, username);
  }

  log.info(`Forgot ${sessionIds.length} session(s) tagged "${normalizedTag}"`);
  deleteStaleProfiles(username);
  triggerProfileRegeneration(username);
  return sessionIds.length;
};

/**
 * Forget ALL user memory except sessions created within the last FORGET_BUFFER_HOURS.
 * Returns the number of gists deleted.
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

  deleteStaleProfiles(username);
  if (recentIds.size > 0) {
    triggerProfileRegeneration(username);
  }

  return { deleted, buffered: recentIds.size };
};
