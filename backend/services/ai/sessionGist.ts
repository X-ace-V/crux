// services/ai/sessionGist.ts
// Per-session gist: a durable distillation written to sqlite for retrieval.
// Runs after the daily-summary merge and reuses the transcript + tags the
// summarizer already produced; failure here is non-fatal for the rest of the
// pipeline (see dailySummary.ts).

import { callLLM } from './dailySummary.js';
import type { SummaryData } from './dailySummary.js';
import { upsertSessionGist, upsertSessionTags, upsertGistEmbedding } from '../storage/database.js';
import { generateEmbedding } from './embeddings.js';
import type { ChatSession } from '../../types/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SESSION_GIST');

// ── Limits ──

const GIST_MAX_TOKENS = 600;
const GIST_MIN_LENGTH = 40;
const FALLBACK_TITLE = 'Untitled session';

// ── Prompt ──

const GIST_PROMPT = `You are a session distiller. From the user↔assistant transcript below, produce a compact Markdown "gist" optimized for being retrieved later via keyword search.

Output format (Markdown - no code fences, no preamble, no commentary):

# <one-line title, 3-8 words, concrete and specific>

## Decisions
- <each meaningful decision, choice, or conclusion the user reached, one bullet>

## Files & artifacts
- <files, paths, or artifacts touched or referenced - if none, write "- (none)">

## Errors resolved
- <each error the user hit and the fix that worked - if none, write "- (none)">

## Snippets
- <verbatim short snippets (commands, queries, key lines) the user will want to find by keyword. Quote in backticks. Max 3 snippets, each under 120 chars. If none, write "- (none)">

Rules:
- Be terse. The whole gist must fit comfortably in 600 tokens.
- Prefer concrete nouns (postgres, drizzle, tailwind, App.tsx) over vague verbs (fixed, improved, refactored).
- NEVER invent decisions, files, errors, or snippets that aren't in the transcript.
- NEVER include personal/sensitive information (names, emails, secrets, tokens, financial data).
- If a section has nothing real to put in it, write "- (none)" - do not pad.
- Output ONLY the Markdown gist. No JSON, no fences, no explanation.`;

// ── Helpers ──

const sanitizeTags = (tags: string[]): string[] => {
  const cleaned = tags
    .map((tag) => tag.toLowerCase().trim().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, ''))
    .filter((tag) => tag.length >= 2 && tag.length <= 32);
  return Array.from(new Set(cleaned));
};

const extractTitleFromGist = (gistMd: string): string => {
  const firstLine = gistMd.split('\n').find((line) => line.trim().length > 0);
  if (!firstLine) return FALLBACK_TITLE;
  return firstLine.replace(/^#+\s*/, '').trim() || FALLBACK_TITLE;
};

const buildFallbackGist = (session: ChatSession, summaryData: SummaryData): string => {
  const title = session.title || summaryData.chatSummary[0] || FALLBACK_TITLE;
  const decisions = summaryData.chatSummary.length > 0
    ? summaryData.chatSummary.map((line) => `- ${line}`).join('\n')
    : '- (none)';
  return [
    `# ${title.slice(0, 80)}`,
    '',
    '## Decisions',
    decisions,
    '',
    '## Files & artifacts',
    '- (none)',
    '',
    '## Errors resolved',
    '- (none)',
    '',
    '## Snippets',
    '- (none)',
  ].join('\n');
};

// ── Public API ──

export const writeSessionGist = async (params: {
  session: ChatSession;
  summaryData: SummaryData;
  transcript: string;
  provider: string;
  model: string;
  username: string;
}): Promise<void> => {
  const { session, summaryData, transcript, provider, model, username } = params;

  const rawGist = await callLLM(provider, model, GIST_PROMPT, transcript, GIST_MAX_TOKENS, username);

  // Reject suspiciously short outputs (truncated, refused, or empty) and fall
  // back to a structural gist built from the summarizer's bullets so the
  // session is still retrievable by tags later.
  const usableGist = rawGist && rawGist.trim().length >= GIST_MIN_LENGTH
    ? rawGist.trim()
    : buildFallbackGist(session, summaryData);

  if (!rawGist || rawGist.trim().length < GIST_MIN_LENGTH) {
    log.warn(`Gist for ${session.id} fell back (raw length=${rawGist?.length ?? 0})`);
  }

  const title = extractTitleFromGist(usableGist);

  await upsertSessionGist({
    sessionId: session.id,
    title,
    gistMd: usableGist,
    folderPath: session.folderPath,
    channel: null,
  });

  const tags = sanitizeTags(summaryData.tags);
  if (tags.length > 0) {
    await upsertSessionTags(session.id, tags);
  }

  // Embed the gist for semantic search. Non-fatal — FTS5 keyword search still
  // works as a fallback when no embedding provider is configured.
  const embeddingResult = await generateEmbedding(usableGist).catch((error: unknown) => {
    log.warn(`Embedding failed for ${session.id}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  });
  if (embeddingResult) {
    await upsertGistEmbedding({
      sessionId: session.id,
      vector: embeddingResult.vector,
      model: embeddingResult.model,
      dimensions: embeddingResult.dimensions,
    });
    log.info(`Wrote gist for ${session.id} (${usableGist.length} chars, ${tags.length} tags, embedded ${embeddingResult.model})`);
  } else {
    log.info(`Wrote gist for ${session.id} (${usableGist.length} chars, ${tags.length} tags, no embedding)`);
  }
};
