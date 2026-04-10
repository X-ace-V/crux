// services/ai/memoryInjector.ts
// Retrieves relevant gists for the user's first message and formats them
// as a sanitized context block to append to the system prompt.
// Runs on the backend (Node.js), NOT in the plugin subprocess.

import { generateEmbedding, cosineSimilarity } from './embeddings.js';
import { searchSessionGists, getAllGistEmbeddings, getSessionGist } from '../storage/database.js';
import { buildMemoryContextBlock, MAX_GISTS_INJECTED } from './gistSanitizer.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEMORY_INJECT');

// ── Limits ──

const HYBRID_FTS_WEIGHT = 0.5;
const HYBRID_EMB_WEIGHT = 0.5;
const PROJECT_BOOST = 0.1;
const SEARCH_POOL_SIZE = MAX_GISTS_INJECTED * 3;
const MIN_SIMILARITY_THRESHOLD = 0.3;

// Relevance gate: the top-scoring gist must exceed this threshold for injection
// to happen at all. Below this, the message is treated as unrelated to past
// sessions and the system prompt stays clean. Tuned so that generic messages
// ("hello", "write a haiku") score below the gate while genuine references
// ("the webhook bug", "that Postgres config") score above it.
const MIN_INJECTION_SCORE = 0.35;

// ── Hybrid search (mirrors the plugin logic but runs in Node.js) ──

interface ScoredGist {
  sessionId: string;
  title: string | null;
  gistMd: string;
  updatedAt: string;
  tags: string[];
  score: number;
}

/**
 * Search for the most relevant past gists given the user's first message.
 * Returns a sanitized context block ready to append to the system prompt,
 * or null if no relevant gists are found.
 *
 * This runs entirely on the backend — no plugin involvement, no external
 * API calls (embedding is local bge-small-en-v1.5).
 */
export const getMemoryContextForMessage = async (
  userMessage: string,
  currentFolderPath?: string | null,
): Promise<string | null> => {
  try {
    if (!userMessage || userMessage.trim().length < 5) return null;

    // Phase 1: FTS5 keyword search
    const ftsHits = await searchSessionGists({
      query: userMessage,
      limit: SEARCH_POOL_SIZE,
    });

    // Phase 2: Embedding cosine search
    const queryEmbedding = await generateEmbedding(userMessage);

    let scoredResults: ScoredGist[];

    if (queryEmbedding && ftsHits.length > 0) {
      const storedEmbeddings = await getAllGistEmbeddings(queryEmbedding.model);
      const embScoreMap = new Map<string, number>();

      for (const stored of storedEmbeddings) {
        const similarity = cosineSimilarity(queryEmbedding.vector, stored.vector);
        if (similarity >= MIN_SIMILARITY_THRESHOLD) {
          embScoreMap.set(stored.sessionId, similarity);
        }
      }

      // Normalize BM25 scores for merging
      const ftsRanks = ftsHits.map((h) => h.rank);
      const minRank = Math.min(...ftsRanks);
      const maxRank = Math.max(...ftsRanks);
      const ftsRange = maxRank - minRank || 1;

      scoredResults = ftsHits.map((hit) => {
        const ftsScore = 1 - (hit.rank - minRank) / ftsRange;
        const embScore = embScoreMap.get(hit.sessionId) ?? 0;
        const projectBoost = (currentFolderPath && hit.folderPath === currentFolderPath) ? PROJECT_BOOST : 0;
        return {
          sessionId: hit.sessionId,
          title: hit.title,
          gistMd: hit.gistMd,
          updatedAt: hit.updatedAt,
          tags: hit.tags,
          score: HYBRID_FTS_WEIGHT * ftsScore + HYBRID_EMB_WEIGHT * embScore + projectBoost,
        };
      });

      // Also include embedding-only hits (semantic matches that FTS5 missed)
      for (const [sessionId, similarity] of embScoreMap) {
        if (scoredResults.some((r) => r.sessionId === sessionId)) continue;
        const gist = await getSessionGist(sessionId);
        if (!gist) continue;
        scoredResults.push({
          sessionId,
          title: gist.title,
          gistMd: gist.gistMd,
          updatedAt: gist.updatedAt,
          tags: [],
          score: HYBRID_EMB_WEIGHT * similarity,
        });
      }

      scoredResults.sort((a, b) => b.score - a.score);
    } else {
      // No embeddings available — pure FTS5 ranking
      scoredResults = ftsHits.map((hit) => ({
        sessionId: hit.sessionId,
        title: hit.title,
        gistMd: hit.gistMd,
        updatedAt: hit.updatedAt,
        tags: hit.tags,
        score: -hit.rank,
      }));
    }

    const topGists = scoredResults.slice(0, MAX_GISTS_INJECTED);
    if (topGists.length === 0) return null;

    // Relevance gate: skip injection when the best match isn't strong enough.
    // This prevents generic messages from polluting the prompt with unrelated
    // past context. The agent can still call search_past_chats explicitly if
    // the user asks for recall in a follow-up.
    const bestScore = topGists[0].score;
    if (bestScore < MIN_INJECTION_SCORE) {
      log.debug(`Top gist score ${bestScore.toFixed(3)} below threshold ${MIN_INJECTION_SCORE}, skipping injection`);
      return null;
    }

    // Only inject gists that individually clear the threshold — don't drag in
    // marginally-related noise behind a strong lead hit.
    const relevantGists = topGists.filter((g) => g.score >= MIN_INJECTION_SCORE);
    const contextBlock = buildMemoryContextBlock(relevantGists);

    if (contextBlock) {
      log.info(`Injecting ${relevantGists.length} gist(s) into system prompt (top score: ${bestScore.toFixed(3)})`);
    }

    return contextBlock;
  } catch (error: unknown) {
    log.warn(`Memory injection failed (non-fatal): ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};
