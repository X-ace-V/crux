// custom-plugin/memory-tools.ts
// Agent-callable retrieval over the user's per-session gist store.
// Runs inside the opencode plugin runtime (Bun), so it uses bun:sqlite
// (built-in) rather than better-sqlite3 (Node-only native module).

import { z } from 'zod';
import { getUserPaths } from '../config.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('MEMORY_TOOLS');

// ── Limits ──

const DEFAULT_RESULT_LIMIT = 5;
const MAX_RESULT_LIMIT = 10;
const MAX_GIST_PREVIEW_CHARS = 600;
const SEARCH_TAG_BOOST = 0.5;

// ── Bun-compatible SQLite adapter ──
// The opencode plugin runtime is Bun, which ships bun:sqlite but does NOT
// support the better-sqlite3 native module. We load bun:sqlite lazily via
// dynamic import so TypeScript (which type-checks against Node) doesn't choke.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DatabaseClass: any = null;

const loadDatabaseClass = async (): Promise<any> => {
  if (DatabaseClass) return DatabaseClass;
  try {
    // Primary path: running inside Bun (opencode subprocess)
    const bunSqlite = await import('bun:sqlite' as string);
    DatabaseClass = bunSqlite.Database;
  } catch {
    // Fallback: running inside Node.js (test harness / future migration)
    const betterSqlite = await import('better-sqlite3');
    DatabaseClass = betterSqlite.default;
  }
  return DatabaseClass;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const dbCache = new Map<string, any>();

const getReadOnlyDb = async (username: string): Promise<any> => {
  const cached = dbCache.get(username);
  if (cached) return cached;

  const DbClass = await loadDatabaseClass();
  const sqlitePath = getUserPaths(username).sqlitePath;
  const db = new DbClass(sqlitePath, { readonly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  dbCache.set(username, db);
  return db;
};

// ── Query helpers ──

// FTS5's MATCH parser chokes on punctuation and reserved words (AND/OR/NOT).
// Strip everything but [a-z0-9_], require ≥2-char tokens, and OR the prefixes
// together so "react hooks" becomes `react* OR hooks*`.
const buildFtsMatchExpression = (rawQuery: string): string | null => {
  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9_]/g, ''))
    .filter((word) => word.length >= 2);
  if (tokens.length === 0) return null;
  return tokens.map((word) => `${word}*`).join(' OR ');
};

interface GistHit {
  sessionId: string;
  title: string | null;
  gistMd: string;
  folderPath: string | null;
  createdAt: string;
  updatedAt: string;
  rank: number;
  tags: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queryGists = (db: any, matchExpr: string, limit: number, tagFilter: string | null): GistHit[] => {
  const tagJoin = tagFilter
    ? 'JOIN session_tags t ON t.session_id = g.session_id AND t.tag = ?'
    : '';
  const tagParams = tagFilter ? [tagFilter] : [];

  const rows = db.prepare(`
    SELECT g.session_id, g.title, g.gist_md, g.folder_path, g.created_at, g.updated_at,
           bm25(session_gists_fts) AS rank
    FROM session_gists_fts
    JOIN session_gists g ON g.rowid = session_gists_fts.rowid
    ${tagJoin}
    WHERE session_gists_fts MATCH ?
    ORDER BY rank
    LIMIT ?
  `).all(...tagParams, matchExpr, limit) as any[];

  if (rows.length === 0) return [];

  const sessionIds = rows.map((row: any) => row.session_id);
  const placeholders = sessionIds.map(() => '?').join(',');
  const tagRows = db.prepare(
    `SELECT session_id, tag FROM session_tags WHERE session_id IN (${placeholders})`,
  ).all(...sessionIds) as { session_id: string; tag: string }[];

  const tagsBySession = new Map<string, string[]>();
  for (const { session_id, tag } of tagRows) {
    const existing = tagsBySession.get(session_id) ?? [];
    existing.push(tag);
    tagsBySession.set(session_id, existing);
  }

  return rows.map((row: any) => ({
    sessionId: row.session_id,
    title: row.title,
    gistMd: row.gist_md,
    folderPath: row.folder_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rank: (row.rank as number) - (tagFilter ? SEARCH_TAG_BOOST : 0),
    tags: tagsBySession.get(row.session_id) ?? [],
  }));
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queryByTagOnly = (db: any, tag: string, limit: number): GistHit[] => {
  const rows = db.prepare(`
    SELECT g.session_id, g.title, g.gist_md, g.folder_path, g.created_at, g.updated_at
    FROM session_gists g
    JOIN session_tags t ON t.session_id = g.session_id
    WHERE t.tag = ?
    ORDER BY g.updated_at DESC
    LIMIT ?
  `).all(tag, limit) as any[];

  return rows.map((row: any) => ({
    sessionId: row.session_id,
    title: row.title,
    gistMd: row.gist_md,
    folderPath: row.folder_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rank: 0,
    tags: [tag],
  }));
};

// ── Embedding-based semantic search ──

// The local bge-small-en-v1.5 model runs in the backend's Node.js process.
// The plugin (running in Bun) calls the backend's internal endpoint to get
// query embeddings — no API keys needed, same model for every user.
const BACKEND_EMBED_URL = `http://127.0.0.1:${process.env.CRUX_BACKEND_PORT || 3000}/api/internal/embed-query`;

interface QueryEmbedding {
  vector: Float32Array;
  model: string;
}

const getQueryEmbedding = async (text: string): Promise<QueryEmbedding | null> => {
  try {
    const response = await fetch(BACKEND_EMBED_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!response.ok) return null;

    const data = await response.json() as { vector: number[]; model: string; dimensions: number };
    if (!data.vector || data.vector.length === 0) return null;

    return { vector: new Float32Array(data.vector), model: data.model };
  } catch {
    return null;
  }
};

const cosineSimilarity = (a: Float32Array, b: Float32Array): number => {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator === 0 ? 0 : dot / denominator;
};

interface EmbeddingHit {
  sessionId: string;
  similarity: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const searchByEmbedding = (db: any, queryEmb: QueryEmbedding, limit: number): EmbeddingHit[] => {
  const rows = db.prepare(
    `SELECT session_id, vector, dimensions FROM gist_embeddings WHERE model = ?`,
  ).all(queryEmb.model) as any[];

  if (rows.length === 0) return [];

  const scored: EmbeddingHit[] = [];
  for (const row of rows) {
    const buf: Uint8Array = row.vector;
    const stored = new Float32Array(buf.buffer, buf.byteOffset, row.dimensions);
    const similarity = cosineSimilarity(queryEmb.vector, stored);
    scored.push({ sessionId: row.session_id, similarity });
  }

  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, limit);
};

// Merge FTS5 keyword hits and embedding cosine hits into a single ranked list.
// FTS5 BM25 scores are negative (lower = better); we normalize both to [0,1]
// and combine with equal weights.
const HYBRID_FTS_WEIGHT = 0.5;
const HYBRID_EMB_WEIGHT = 0.5;

const mergeHybridResults = (
  ftsHits: GistHit[],
  embHits: EmbeddingHit[],
  limit: number,
): GistHit[] => {
  if (embHits.length === 0) return ftsHits.slice(0, limit);
  if (ftsHits.length === 0) return [];

  // Normalize BM25: convert negative ranks to [0,1] where 1 = best match
  const ftsRanks = ftsHits.map((h) => h.rank);
  const minRank = Math.min(...ftsRanks);
  const maxRank = Math.max(...ftsRanks);
  const ftsRange = maxRank - minRank || 1;

  const ftsScoreMap = new Map<string, { hit: GistHit; normalizedScore: number }>();
  for (const hit of ftsHits) {
    // BM25: lower rank = better, so invert
    const normalizedScore = 1 - (hit.rank - minRank) / ftsRange;
    ftsScoreMap.set(hit.sessionId, { hit, normalizedScore });
  }

  // Build embedding score map
  const embScoreMap = new Map<string, number>();
  for (const eh of embHits) {
    embScoreMap.set(eh.sessionId, eh.similarity);
  }

  // All unique session IDs from both result sets
  const allSessionIds = new Set([...ftsScoreMap.keys(), ...embScoreMap.keys()]);
  const merged: { sessionId: string; score: number; hit: GistHit }[] = [];

  for (const sessionId of allSessionIds) {
    const ftsEntry = ftsScoreMap.get(sessionId);
    if (!ftsEntry) continue; // Only include sessions that have a gist hit (FTS5 is the baseline)

    const ftsScore = ftsEntry.normalizedScore;
    const embScore = embScoreMap.get(sessionId) ?? 0;
    const finalScore = HYBRID_FTS_WEIGHT * ftsScore + HYBRID_EMB_WEIGHT * embScore;
    merged.push({ sessionId, score: finalScore, hit: ftsEntry.hit });
  }

  merged.sort((a, b) => b.score - a.score);
  return merged.slice(0, limit).map((m) => m.hit);
};

// ── Output formatting ──

const formatHitDate = (isoTimestamp: string): string => isoTimestamp.slice(0, 10);

const truncateGistBody = (gistMd: string): string => {
  if (gistMd.length <= MAX_GIST_PREVIEW_CHARS) return gistMd;
  return `${gistMd.slice(0, MAX_GIST_PREVIEW_CHARS).trimEnd()}\n…`;
};

const formatHits = (hits: GistHit[]): string => {
  const blocks = hits.map((hit) => {
    const headerTitle = hit.title || 'Untitled session';
    const dateLabel = formatHitDate(hit.updatedAt);
    const tagSuffix = hit.tags.length > 0 ? ` - tags: ${hit.tags.join(', ')}` : '';
    const folderSuffix = hit.folderPath ? ` - folder: ${hit.folderPath}` : '';
    return [
      `## ${headerTitle} (${dateLabel})${tagSuffix}${folderSuffix}`,
      `_session id: ${hit.sessionId}_`,
      '',
      truncateGistBody(hit.gistMd),
    ].join('\n');
  });
  return blocks.join('\n\n---\n\n');
};

// ── Public tool surface ──

export const memoryTools = {
  search_past_chats: {
    description: `Search the user's past chat sessions by keyword and/or topic tag. Use this whenever the user references previous work, asks "what did we decide about X", "where did I leave off on Y", or you need durable context that isn't in the current session. Returns the most relevant gists (title, date, tags, decisions, files, snippets) ranked by BM25 keyword relevance with an optional tag boost. If you don't know the right tag, just pass the query - tags are optional.`,
    args: {
      query: z.string().describe('Free-text keyword query - concrete nouns work best (file names, libraries, error messages, decisions). Required.'),
      tag: z.string().optional().describe('Optional topic slug to filter by (lowercase, e.g. "postgres", "auth-refactor"). When provided, only gists tagged with this slug are considered.'),
      limit: z.number().int().optional().describe(`Max results (1-${MAX_RESULT_LIMIT}, default ${DEFAULT_RESULT_LIMIT}).`),
    },
    async execute(args: { query: string; tag?: string; limit?: number }) {
      try {
        const username = process.env.CRUX_USERNAME;
        if (!username) {
          return 'Memory search unavailable: CRUX_USERNAME is not set in the plugin environment.';
        }

        const limit = Math.max(1, Math.min(args.limit ?? DEFAULT_RESULT_LIMIT, MAX_RESULT_LIMIT));
        const tagFilter = args.tag ? args.tag.trim().toLowerCase() : null;

        const sqlitePath = getUserPaths(username).sqlitePath;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let db: any;
        try {
          db = await getReadOnlyDb(username);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          log.warn(`Cannot open sqlite for ${username} at ${sqlitePath}: ${msg}`);
          return `No past chats indexed yet. (debug: username=${username}, path=${sqlitePath}, error=${msg})`;
        }

        const matchExpr = buildFtsMatchExpression(args.query);

        // Phase 1: FTS5 keyword search (fast, always available)
        let ftsHits: GistHit[];
        if (matchExpr) {
          // Fetch extra results so the hybrid merger has room to re-rank
          ftsHits = queryGists(db, matchExpr, limit * 2, tagFilter);
        } else if (tagFilter) {
          ftsHits = queryByTagOnly(db, tagFilter, limit);
        } else {
          return 'Query produced no searchable tokens. Use concrete keywords (file names, libraries, error messages) or pass a tag.';
        }

        // Phase 2: Embedding cosine search (slower, requires provider key).
        // Falls back gracefully to FTS5-only when embeddings are unavailable.
        let hits: GistHit[];
        const queryEmb = await getQueryEmbedding(args.query).catch(() => null);
        if (queryEmb && ftsHits.length > 0) {
          const embHits = searchByEmbedding(db, queryEmb, limit * 2);
          hits = mergeHybridResults(ftsHits, embHits, limit);
        } else {
          hits = ftsHits.slice(0, limit);
        }

        if (hits.length === 0) {
          const tagNote = tagFilter ? ` with tag "${tagFilter}"` : '';
          return `No past chats matched "${args.query}"${tagNote}.`;
        }

        const summary = `Found ${hits.length} past chat${hits.length === 1 ? '' : 's'}:`;
        return `${summary}\n\n${formatHits(hits)}`;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.error('search_past_chats failed:', message);
        return `Failed to search past chats: ${message}`;
      }
    },
  },
};
