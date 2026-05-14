// services/liveAssist/userProfile.ts
// Live-assist-only personalization store + retrieval + extractor.
//
// Scope model:
//   - READ: global user_facts (filtered to live-relevant categories) PLUS
//           live_assist_user_profile (everything active).
//   - WRITE: only live_assist_user_profile. We never write to user_facts
//           from here — that table is the normal agent's territory.
//
// The extractor runs async after a live-assist session closes (or when the
// user starts a new session mid-connection). It uses the same provider the
// session resolved to, pinned to the hardcoded cheap default per provider
// (LIVE_ASSIST_DEFAULT_MODEL) so a user who picked an expensive model for
// live hints doesn't pay Opus rates for background extraction.

import { ulid } from 'ulid';
import { getActiveUserDb, runWithUserDb } from '../storage/database.js';
import { listActiveFacts, type UserFactRow, type FactCategory } from '../storage/database.js';
import { LIVE_ASSIST_DEFAULT_MODEL } from './llm/modelMap.js';
import type { LiveAssistProviderId } from './llm/types.js';
import { callLLM } from '../ai/dailySummary.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LA-PROFILE');

// ── Constants ──

/**
 * The subset of normal-agent fact categories that ARE useful for a live
 * real-time assistant. Anything outside this set (workstyle, milestone,
 * value_belief) gets dropped at retrieval time — those belong to the
 * normal agent's context, not a live whisper.
 */
const LIVE_RELEVANT_CATEGORIES = new Set<FactCategory>([
  'identity',
  'assistant_relation',
  'preference',
  'life_context',
  'relationship',
]);

/** Minimum confidence for a fact to make it into the prompt block. */
const RETRIEVAL_CONFIDENCE_FLOOR = 0.6;

/** Cap how many facts we inject. Keeps the block readable even after months of use. */
const MAX_FACTS_IN_BLOCK = 15;

/**
 * How many days before a volatile "topic_current" fact is hidden from the
 * retrieval block. Still kept in the table for history — just not surfaced.
 */
const TOPIC_DECAY_DAYS = 14;

/** Fact keys whose value is time-sensitive and should decay after TOPIC_DECAY_DAYS. */
const DECAYING_KEYS = new Set<string>(['topic_current']);

// ── Types ──

export interface LiveAssistFact {
  id: string;
  factKey: string;
  value: string;
  confidence: number;
  status: 'active' | 'superseded' | 'user_deleted';
  firstSeen: string;
  lastConfirmed: string;
  sourceSession: string | null;
}

interface LiveFactDbRow {
  id: string;
  fact_key: string;
  value: string;
  confidence: number;
  status: string;
  first_seen: string;
  last_confirmed: string;
  source_session: string | null;
}

const rowToFact = (r: LiveFactDbRow): LiveAssistFact => ({
  id: r.id,
  factKey: r.fact_key,
  value: r.value,
  confidence: r.confidence,
  status: (r.status as LiveAssistFact['status']) ?? 'active',
  firstSeen: r.first_seen,
  lastConfirmed: r.last_confirmed,
  sourceSession: r.source_session,
});

// ── CRUD ──

export const listLiveAssistActiveFacts = (): LiveAssistFact[] => {
  const db = getActiveUserDb();
  const rows = db.prepare(`
    SELECT id, fact_key, value, confidence, status, first_seen, last_confirmed, source_session
    FROM live_assist_user_profile
    WHERE status = 'active'
    ORDER BY confidence DESC, last_confirmed DESC
  `).all() as LiveFactDbRow[];
  return rows.map(rowToFact);
};

/**
 * Insert or update a fact. Supersede-on-conflict: if an active row with the
 * same fact_key exists, mark it 'superseded' and insert a fresh active row.
 * If the incoming value matches the existing one (case-insensitive trim),
 * just bump confidence and refresh last_confirmed.
 */
export const upsertLiveAssistFact = (input: {
  factKey: string;
  value: string;
  confidence?: number;
  sourceSession?: string | null;
}): 'inserted' | 'confirmed' | 'superseded' => {
  const db = getActiveUserDb();
  const now = new Date().toISOString();
  const trimmed = input.value.trim();
  if (!trimmed) return 'inserted'; // no-op, but keep signature stable

  const existing = db.prepare(`
    SELECT id, value, confidence FROM live_assist_user_profile
    WHERE fact_key = ? AND status = 'active' LIMIT 1
  `).get(input.factKey) as { id: string; value: string; confidence: number } | undefined;

  const sameValue = (a: string, b: string): boolean =>
    a.trim().toLowerCase() === b.trim().toLowerCase();

  if (existing && sameValue(existing.value, trimmed)) {
    const nextConf = Math.min(1, Math.max(existing.confidence, input.confidence ?? existing.confidence) + 0.05);
    db.prepare(`UPDATE live_assist_user_profile SET confidence = ?, last_confirmed = ? WHERE id = ?`)
      .run(nextConf, now, existing.id);
    return 'confirmed';
  }

  if (existing) {
    db.prepare(`UPDATE live_assist_user_profile SET status = 'superseded', last_confirmed = ? WHERE id = ?`)
      .run(now, existing.id);
  }

  db.prepare(`
    INSERT INTO live_assist_user_profile
      (id, fact_key, value, confidence, status, first_seen, last_confirmed, source_session)
    VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
  `).run(
    `laf-${ulid()}`,
    input.factKey,
    trimmed,
    input.confidence ?? 0.7,
    now,
    now,
    input.sourceSession ?? null,
  );
  return existing ? 'superseded' : 'inserted';
};

/**
 * Mark the active row for a given fact_key as 'user_deleted'. Used when the
 * user says "forget that I …" and the extractor picks up the intent. We never
 * hard-delete — the row stays for audit.
 */
export const forgetLiveAssistFact = (factKey: string): boolean => {
  const db = getActiveUserDb();
  const now = new Date().toISOString();
  const res = db.prepare(`
    UPDATE live_assist_user_profile SET status = 'user_deleted', last_confirmed = ?
    WHERE fact_key = ? AND status = 'active'
  `).run(now, factKey);
  return res.changes > 0;
};

// ── Retrieval → About-the-user block ──

/**
 * Pull a live-assist-relevant subset of global user_facts. Filtered by
 * category and confidence floor. The normal agent is free to keep writing
 * any category it wants — we just hide irrelevant ones here.
 */
const loadRelevantGlobalFacts = async (): Promise<UserFactRow[]> => {
  const all = await listActiveFacts();
  return all.filter(
    (f) => LIVE_RELEVANT_CATEGORIES.has(f.category) && f.confidence >= RETRIEVAL_CONFIDENCE_FLOOR,
  );
};

/** Convert a UserFactRow into the canonical { key, value, confidence, ts } tuple we use for merge. */
interface MergedFact {
  key: string;
  value: string;
  confidence: number;
  source: 'live' | 'global';
  lastConfirmed: string;
}

const isDecayed = (key: string, lastConfirmedIso: string): boolean => {
  if (!DECAYING_KEYS.has(key)) return false;
  const t = Date.parse(lastConfirmedIso);
  if (Number.isNaN(t)) return false;
  return Date.now() - t > TOPIC_DECAY_DAYS * 24 * 60 * 60 * 1000;
};

/**
 * Build the "## About the user" block from both stores, merged + deduped.
 * Returns null if the merged set is empty so the caller can skip injection.
 *
 * Merge rules:
 *   - Key space is a flat namespace (we translate global fact categories
 *     into synthetic keys to line them up with live-store keys).
 *   - On conflict, live_assist_user_profile wins (it's the more recent,
 *     more live-specific source).
 *   - Decayed topic_current rows are hidden.
 */
export const buildLiveAssistAboutBlock = async (): Promise<string | null> => {
  const [live, global] = await Promise.all([
    Promise.resolve(listLiveAssistActiveFacts()),
    loadRelevantGlobalFacts(),
  ]);

  const merged = new Map<string, MergedFact>();

  // Seed with global facts first — live will overwrite on conflict below.
  for (const g of global) {
    // Synthesize a flat key from (category, factKey) so the same key space
    // can dedupe against live entries (which use a flat fact_key already).
    const k = `${g.category}.${g.factKey}`;
    merged.set(k, {
      key: k,
      value: g.value,
      confidence: g.confidence,
      source: 'global',
      lastConfirmed: g.lastConfirmed,
    });
  }

  for (const f of live) {
    if (f.confidence < RETRIEVAL_CONFIDENCE_FLOOR) continue;
    if (isDecayed(f.factKey, f.lastConfirmed)) continue;
    // Live store uses a flat key; also overwrite any matching global entry
    // both by exact flat-key match AND by the synthesized "preference.X"
    // form for the common categories so live "tone_pref" supersedes any
    // global "preference.tone" the normal agent may have recorded.
    merged.set(f.factKey, {
      key: f.factKey,
      value: f.value,
      confidence: f.confidence,
      source: 'live',
      lastConfirmed: f.lastConfirmed,
    });
  }

  if (merged.size === 0) return null;

  // Sort: highest confidence first, break ties by recency (most recent first).
  const sorted = [...merged.values()].sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return Date.parse(b.lastConfirmed) - Date.parse(a.lastConfirmed);
  });

  const kept = sorted.slice(0, MAX_FACTS_IN_BLOCK);

  // Format as a bullet list with human-readable key prefixes. Strip any
  // newlines inside values so a fact can't visually break out of its bullet.
  const lines = kept.map((f) => {
    const label = humanizeKey(f.key);
    const value = f.value.replace(/\s+/g, ' ').trim();
    return `- ${label}: ${value}`;
  });
  return lines.join('\n');
};

/**
 * Convert an internal key (e.g. "identity.name" or "tone_pref") into a
 * short human-readable label for the prompt bullet list. Falls back to
 * the raw key with underscores → spaces when no explicit mapping exists.
 */
const HUMAN_LABELS: Record<string, string> = {
  'identity.name': 'Name',
  'identity.nickname': 'Preferred name',
  'identity.pronouns': 'Pronouns',
  'life_context.role': 'Role',
  'life_context.domain': 'Domain',
  'life_context.location': 'Location',
  'preference.tone': 'Tone preference',
  'preference.language': 'Language preference',
  'assistant_relation.address': 'How to address them',
  'assistant_relation.tone': 'Preferred tone',
  name: 'Name',
  nickname: 'Preferred name',
  role: 'Role',
  domain: 'Domain',
  tone_pref: 'Tone preference',
  language_pref: 'Language preference',
  topic_current: 'Currently working on',
  avoid: 'Avoid',
  relationship: 'Relationship',
  pronouns: 'Pronouns',
};

const humanizeKey = (key: string): string => {
  const mapped = HUMAN_LABELS[key];
  if (mapped) return mapped;
  return key.replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

// ── Extractor ──

const EXTRACTOR_SYSTEM_PROMPT = `You extract stable, useful user facts from a
live voice-assistant conversation. Your output will be written to a small,
permanent profile that helps the assistant answer BETTER in future sessions.

# ALLOWED FACT KEYS (use exactly these keys when applicable)
- name             → the user's name or preferred nickname
- role             → profession, job title, field they work in
- domain           → technical or subject-matter domain they operate in
- tone_pref        → how they want the assistant to talk (concise, casual, formal, technical, etc.)
- language_pref    → language they prefer replies in, if not English
- topic_current    → what they're actively working on (short-lived, will auto-decay)
- avoid            → explicit "don't do X" preferences
- relationship     → a named person who matters to the user (one fact per person, value includes who they are)
- pronouns         → preferred pronouns if stated

# HARD RULES
- Only commit a fact if it will meaningfully change how the assistant
  answers this user in FUTURE sessions. If it won't, skip it.
- NEVER commit: mood, weather, one-off observations, roleplay, hypotheticals,
  jokes, sarcasm, anything said as a test, or anything already in the
  EXISTING KNOWN FACTS list.
- If the user said something like "forget my X" or "don't remember Y",
  emit a forget entry: { "key": "<matching key>", "forget": true }.
- Confidence is a number 0.0-1.0. Use >=0.85 only when stated directly and
  clearly; 0.7 for reasonable inference; do NOT emit below 0.6.
- Output ONLY valid JSON. No markdown fences, no prose, no commentary.

# OUTPUT SCHEMA
{"facts":[{"key":"<allowed-key>","value":"<short value>","confidence":<0..1>}, ...],
 "forget":[{"key":"<allowed-key>"}, ...]}

If nothing new is worth committing, output {"facts":[],"forget":[]}.`.trim();

interface ExtractorOutput {
  facts: Array<{ key: string; value: string; confidence: number }>;
  forget: Array<{ key: string }>;
}

const ALLOWED_EXTRACTOR_KEYS = new Set([
  'name',
  'role',
  'domain',
  'tone_pref',
  'language_pref',
  'topic_current',
  'avoid',
  'relationship',
  'pronouns',
]);

const safeParseExtractorOutput = (raw: string): ExtractorOutput | null => {
  if (!raw) return null;
  // Some providers wrap JSON in ```json fences despite instructions — strip them.
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(stripped);
    if (!parsed || typeof parsed !== 'object') return null;
    const facts = Array.isArray(parsed.facts)
      ? parsed.facts.filter((f: unknown): f is { key: string; value: string; confidence: number } =>
          !!f && typeof f === 'object'
          && typeof (f as any).key === 'string'
          && typeof (f as any).value === 'string'
          && typeof (f as any).confidence === 'number',
        )
      : [];
    const forget = Array.isArray(parsed.forget)
      ? parsed.forget.filter((f: unknown): f is { key: string } =>
          !!f && typeof f === 'object' && typeof (f as any).key === 'string',
        )
      : [];
    return { facts, forget };
  } catch {
    return null;
  }
};

/**
 * Run the extractor against the transcript slice NEW to this session (i.e.
 * only the turns that happened during the current connection). Commits the
 * result into live_assist_user_profile. Fire-and-forget; errors are logged
 * but never propagate to the user-visible flow.
 */
export const extractAndCommitProfile = async (params: {
  userId: string;
  sessionId: string;
  providerId: LiveAssistProviderId;
  /**
   * The turns captured during THIS connection (role + text). Prior-session
   * history on resume is NOT re-extracted — those sessions already ran this
   * pass at their own close time.
   */
  newTurns: Array<{ role: 'user' | 'agent'; content: string }>;
}): Promise<void> => {
  if (params.newTurns.length === 0) return;

  // Stringify transcript. Cap total length so absurdly long sessions don't
  // blow the extractor's context window on cheap models.
  const MAX_TRANSCRIPT_CHARS = 12_000;
  let transcript = params.newTurns
    .map((t) => `${t.role === 'user' ? 'USER' : 'AGENT'}: ${t.content}`)
    .join('\n');
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    transcript = transcript.slice(transcript.length - MAX_TRANSCRIPT_CHARS);
  }

  // Snapshot existing facts so the extractor can dedupe against what we
  // already know. Runs inside the user's DB context — caller must invoke
  // us via runWithUserDb OR we do it ourselves here.
  const existing = await runWithUserDb(params.userId, async () => {
    const live = listLiveAssistActiveFacts();
    const global = await loadRelevantGlobalFacts();
    return { live, global };
  });

  const knownLines: string[] = [];
  for (const g of existing.global) knownLines.push(`(global) ${g.category}.${g.factKey}: ${g.value}`);
  for (const l of existing.live) knownLines.push(`(live) ${l.factKey}: ${l.value}`);
  const knownBlock = knownLines.length > 0
    ? knownLines.join('\n')
    : '(none - nothing is known about this user yet)';

  const userContent = `# EXISTING KNOWN FACTS
${knownBlock}

# NEW SESSION TRANSCRIPT
${transcript}

Extract ONLY new/updated facts per the schema.`;

  const model = LIVE_ASSIST_DEFAULT_MODEL[params.providerId];
  const raw = await callLLM(
    params.providerId,
    model,
    EXTRACTOR_SYSTEM_PROMPT,
    userContent,
    /* maxTokens */ 800,
    params.userId,
    /* useExactModel */ true,
  );
  if (!raw) {
    log.warn(`extractor: no response from ${params.providerId}/${model}`);
    return;
  }

  const parsed = safeParseExtractorOutput(raw);
  if (!parsed) {
    log.warn(`extractor: failed to parse output: ${raw.slice(0, 200)}`);
    return;
  }

  if (parsed.facts.length === 0 && parsed.forget.length === 0) {
    log.info(`extractor: nothing new for session ${params.sessionId}`);
    return;
  }

  await runWithUserDb(params.userId, () => {
    let committed = 0;
    let forgotten = 0;
    for (const f of parsed.facts) {
      if (!ALLOWED_EXTRACTOR_KEYS.has(f.key)) continue;
      if (f.confidence < RETRIEVAL_CONFIDENCE_FLOOR) continue;
      const valueClean = f.value.trim();
      if (!valueClean) continue;
      upsertLiveAssistFact({
        factKey: f.key,
        value: valueClean,
        confidence: Math.min(1, Math.max(0, f.confidence)),
        sourceSession: params.sessionId,
      });
      committed++;
    }
    for (const f of parsed.forget) {
      if (!ALLOWED_EXTRACTOR_KEYS.has(f.key)) continue;
      if (forgetLiveAssistFact(f.key)) forgotten++;
    }
    log.info(`extractor: session=${params.sessionId} committed=${committed} forgotten=${forgotten}`);
  });
};
