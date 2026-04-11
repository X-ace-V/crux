// services/ai/memoryBackfill.ts
// One-time backfill: generates gists + tags + embeddings for sessions that
// predate the memory system. Runs sequentially to avoid hammering the LLM.
// Callable via POST /api/dev/backfill-memory or programmatically.

import {
  getAllSessions,
  getSession,
  getSessionGist,
} from '../storage/database.js';
import {
  callLLM,
  selectCatchUpProvider,
  buildTranscript,
} from './dailySummary.js';
import { writeSessionGist } from './sessionGist.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEMORY_BACKFILL');

// ── Limits ──

const MIN_USER_MESSAGES = 1;
const BACKFILL_DELAY_MS = 500;

const SESSION_SUMMARY_PROMPT = `You are a session summarizer. Analyze the transcript and return a JSON object:

{
  "chatSummary": ["<one-line summary per topic>"],
  "keyInteractions": [],
  "tags": ["<lowercase topic slugs>"]
}

Rules:
- chatSummary: 1-5 items
- tags: 2-8 lowercase slugs, concrete technical terms only
- Return ONLY valid JSON, no fences`;

const parseSummaryJson = (raw: string): { chatSummary: string[]; tags: string[] } => {
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      chatSummary: Array.isArray(parsed.chatSummary) ? parsed.chatSummary : [],
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
    };
  } catch {
    return { chatSummary: [], tags: [] };
  }
};

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// ── Public API ──

export interface BackfillResult {
  processed: number;
  skipped: number;
  failed: number;
  total: number;
}

/**
 * Backfill gists + embeddings for all sessions that don't have a gist yet.
 * Processes sequentially with a delay between sessions to avoid rate limits.
 */
export const backfillUserMemory = async (username: string): Promise<BackfillResult> => {
  const allSessions = await getAllSessions();
  const { provider, model } = selectCatchUpProvider(username);

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  log.info(`Backfill started: ${allSessions.length} total session(s) for user`);

  for (const sessionMeta of allSessions) {
    // Skip sessions that already have a gist
    const existingGist = await getSessionGist(sessionMeta.id);
    if (existingGist) {
      skipped += 1;
      continue;
    }

    // Load full session with messages
    const session = await getSession(sessionMeta.id);
    if (!session) {
      skipped += 1;
      continue;
    }

    const userMessages = session.messages.filter((msg) => msg.role === 'user');
    if (userMessages.length < MIN_USER_MESSAGES) {
      skipped += 1;
      continue;
    }

    const transcript = buildTranscript(session.messages);
    if (!transcript || transcript.length < 20) {
      skipped += 1;
      continue;
    }

    try {
      // Get a lightweight summary with tags for the gist writer
      const rawSummary = await callLLM(provider, model, SESSION_SUMMARY_PROMPT, transcript, 512, username);
      const summaryData = rawSummary
        ? parseSummaryJson(rawSummary)
        : { chatSummary: [], tags: [] };

      await writeSessionGist({
        session,
        summaryData: {
          chatSummary: summaryData.chatSummary,
          keyInteractions: [],
          tags: summaryData.tags,
        },
        transcript,
        provider,
        model,
        username,
      });

      // Also seed user_facts from the transcript. This is the one-shot
      // backfill path for users with pre-existing sessions — it runs the
      // new deep fact extractor over historical conversations so their
      // personalization isn't empty on first use of the new system.
      try {
        const { extractFactsFromTranscript } = await import('./factExtractor.js');
        await extractFactsFromTranscript(transcript, session.id, username, provider, model);
      } catch (error) {
        log.warn(`Backfill fact extraction failed for ${session.id}:`, error);
      }

      processed += 1;
      log.debug(`Backfilled session ${sessionMeta.id} (${processed}/${allSessions.length})`);
    } catch (error: unknown) {
      failed += 1;
      log.error(`Backfill failed for ${sessionMeta.id}:`, error);
    }

    // Rate-limit to avoid hammering the LLM provider
    if (processed + failed < allSessions.length - skipped) {
      await delay(BACKFILL_DELAY_MS);
    }
  }

  log.info(`Backfill complete: ${processed} processed, ${skipped} skipped, ${failed} failed (${allSessions.length} total)`);
  return { processed, skipped, failed, total: allSessions.length };
};
