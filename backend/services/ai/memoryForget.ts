// services/ai/memoryForget.ts
// Cascade-delete functions for the MEMORY layer only.
// Three scopes: single session, by tag, full user wipe (with time buffer).
//
// SAFETY INVARIANT: These functions ONLY touch derived memory tables:
//   - session_gists, session_tags, gist_embeddings (sqlite)
//   - user_facts (sqlite — atomic personalization)
//
// They NEVER touch core data tables:
//   - sessions, messages, message_parts
//
// The user's conversation history is sacred and unaffected by memory operations.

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
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEMORY_FORGET');

// ── Configuration ──

const FORGET_BUFFER_HOURS = 24;

// ── Public API ──

/**
 * Forget a single session's memory. Removes gist, tags, embedding, and any
 * facts sourced from that session.
 */
export const forgetSession = async (sessionId: string, _username: string): Promise<boolean> => {
  const deleted = await deleteSessionGist(sessionId);
  if (!deleted) {
    log.debug(`No gist found for session ${sessionId}, nothing to forget`);
    return false;
  }

  await deleteSessionTags(sessionId);
  await deleteGistEmbedding(sessionId);
  const factsDeleted = await deleteFactsBySession(sessionId);

  log.info(`Forgot session ${sessionId} (${factsDeleted} fact(s) removed)`);
  return true;
};

/**
 * Forget all sessions tagged with `tag`. Returns the number of sessions affected.
 */
export const forgetByTag = async (tag: string, _username: string): Promise<number> => {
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
  }

  log.info(`Forgot ${sessionIds.length} session(s) tagged "${normalizedTag}" (${totalFactsDeleted} fact(s) removed)`);
  return sessionIds.length;
};

/**
 * Forget ALL user memory except sessions created within the last FORGET_BUFFER_HOURS.
 * Returns the number of gists deleted. User facts are ALWAYS wiped fully —
 * they're not sessioned the way gists are.
 */
export const forgetAllUserMemory = async (_username: string): Promise<{ deleted: number; buffered: number }> => {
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

  return { deleted, buffered: recentIds.size };
};
