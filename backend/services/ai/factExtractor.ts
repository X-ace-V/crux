// services/ai/factExtractor.ts
// Atomic fact extraction for the personalization layer.
// Replaces the old pattern-based profile generator. Each extracted fact is a
// discrete record written to the user_facts table with its own embedding for
// on-demand retrieval at chat time.
//
// Two modes:
//   - inline (single user message): fast, runs after each user turn,
//     catches first-person disclosures as they happen ("my name is X").
//   - deep (full transcript): runs during the post-session sweep, catches
//     relationships and workstyle signals that inline extraction misses.

import { callLLM, SUMMARY_MODELS } from './dailySummary.js';
import { generateEmbedding, getEmbeddingModelName } from './embeddings.js';
import { upsertUserFact, type FactCategory, type FactSensitivity } from '../storage/database.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { event } from '../analytics/index.js';

const log = createLogger('FACT_EXTRACT');

// ── Embedding text builder ──
// Facts are stored with an embedding of a SENTENCE, not the raw key:value
// pair, so semantic search against natural-language queries ("do you know my
// name?") hits with high cosine. Terse "name: Parker" scored around 0.30;
// "The user's name is Parker" lands near 0.55+. The wording is per-category
// so relationships, preferences and assistant-bond facts all read naturally
// when embedded.

export const buildFactEmbeddingText = (
  category: FactCategory,
  factKey: string,
  value: string,
): string => {
  const keySuffix = factKey.includes('.') ? factKey.split('.').slice(1).join(' ') : factKey;

  switch (category) {
    case 'identity':
      if (factKey === 'name' || factKey === 'preferred_name') return `The user's name is ${value}.`;
      if (factKey === 'age') return `The user's age is ${value}.`;
      if (factKey === 'location') return `The user lives in ${value}.`;
      if (factKey === 'job.role' || factKey === 'job') return `The user works as ${value}.`;
      if (factKey === 'pronouns') return `The user's pronouns are ${value}.`;
      return `The user's ${keySuffix || factKey} is ${value}.`;
    case 'relationship':
      return `The user has ${keySuffix || 'someone'}: ${value}.`;
    case 'preference':
      return `The user prefers ${keySuffix || factKey}: ${value}.`;
    case 'workstyle':
      return `How the user wants to work: ${value}.`;
    case 'life_context':
      return `The user is currently dealing with ${keySuffix || 'this'}: ${value}.`;
    case 'milestone':
      return `Important date for the user — ${keySuffix || factKey}: ${value}.`;
    case 'value_belief':
      return `The user believes: ${value}.`;
    case 'assistant_relation':
      if (factKey === 'assistant.nickname') return `The user calls the assistant ${value}.`;
      if (factKey === 'assistant.role') return `How the user relates to the assistant: ${value}.`;
      if (factKey === 'assistant.vibe') return `The user's feelings about the assistant: ${value}.`;
      return `User and assistant: ${value}.`;
    default:
      return `${factKey}: ${value}`;
  }
};

// ── Limits ──

const INLINE_MAX_TOKENS = 512;
const DEEP_MAX_TOKENS = 1024;
const MIN_INLINE_MESSAGE_CHARS = 12;
const MAX_FACTS_PER_CALL = 10;
const MAX_VALUE_CHARS = 300;

const FACT_PROVIDER_PRIORITY = ['google', 'openai', 'anthropic', 'xai', 'groq', 'openrouter'] as const;

// ── Schemas ──

const VALID_CATEGORIES: ReadonlySet<FactCategory> = new Set<FactCategory>([
  'identity',
  'relationship',
  'preference',
  'workstyle',
  'life_context',
  'milestone',
  'value_belief',
  'assistant_relation',
]);

const VALID_SENSITIVITIES: ReadonlySet<FactSensitivity> = new Set<FactSensitivity>([
  'normal',
  'sensitive',
]);

interface ExtractedFact {
  category: FactCategory;
  factKey: string;
  value: string;
  confidence: number;
  sensitivity: FactSensitivity;
}

// ── Prompts ──

const CATEGORY_GUIDE = `Categories (pick the SINGLE best one):
- "identity": the user's own name, age, location, gender, job title, native language, pronouns, what the user wants to be CALLED (nickname/preferred name)
- "relationship": specific people or pets the user has a connection to (family, friends, partner, pets) — include their name and any detail given
- "preference": stable likes/dislikes (food, music, hobbies, tools, writing style, communication format)
- "workstyle": how the user works or wants the assistant to work with them (response format, workflow, expertise level, tool preferences, coding conventions)
- "life_context": current, time-bound situations (ongoing projects, health events, stress, travel, deadlines, mood, feelings) — these can decay
- "milestone": dated events (birthdays, anniversaries, interviews, exams, important dates)
- "value_belief": values, opinions, principles the user holds
- "assistant_relation": the bond between the user and the ASSISTANT itself — what the user has decided to CALL the assistant (nickname for the AI), how the user feels about the assistant (trust, affection, frustration), shared references or inside jokes, declared roles ("you are my coding buddy", "treat me like a friend"). This is the relationship-with-Claude/Crux dimension, not with other people.`;

const KEY_GUIDE = `fact_key must be a short, canonical, reusable slug so the SAME concept always maps to the SAME key across chats. Use lowercase dot-notation. Examples:
- identity: "name", "preferred_name", "age", "location", "job.role", "pronouns", "native_language"
- relationship: "family.brother", "family.daughter", "family.spouse", "pet.dog", "friend.close"
- preference: "prefs.food", "prefs.music", "prefs.communication_style", "hobby.primary"
- workstyle: "prefs.response_format", "prefs.confirm_before_action", "expertise.backend", "workflow.style"
- life_context: "current.project", "current.health", "current.stressor", "current.mood"
- milestone: "birthday.brother", "event.interview", "anniversary"
- value_belief: "belief.privacy", "value.work_life_balance"
- assistant_relation: "assistant.nickname" (what user calls the AI), "assistant.role" ("coding buddy", "friend", "therapist"), "assistant.vibe" ("user trusts the assistant", "user treats me like a friend"), "assistant.inside_joke"`;

const RULES = `STRICT RULES:
- Extract ONLY facts the user clearly stated about themselves, their life, or how they want to work. Never infer, guess, or embellish.
- Concrete names, numbers, and specific nouns are gold. Vague generalizations ("user seems busy") are forbidden.
- Each fact is ONE atomic piece of information. Don't bundle multiple facts into one value.
- value must contain the actual fact text, readable by a human ("Shivansh", "brother Rohit, 22, loves cycling", "prefers bullet points with code first").
- value max ${MAX_VALUE_CHARS} chars.
- confidence is 0.0-1.0. Use 0.95+ only when the user stated the fact directly and unambiguously. Use 0.5-0.7 for inferred preferences.
- sensitivity: "sensitive" for health, finances, relationship problems, religion, politics. Otherwise "normal".
- If the message contains NO extractable personal facts (e.g. it's a code question, a math problem, a generic request), return {"facts": []}.
- Output ONLY valid JSON. No markdown fences, no preamble, no commentary.`;

const INLINE_PROMPT = `You are a personal-fact extractor. You will receive ONE message the user just sent to an AI assistant. Extract any atomic facts the user disclosed about themselves OR about how they relate to the assistant.

Capture both directions:
1. Facts ABOUT the user (name, life, relationships, preferences, feelings, what they're working on)
2. Facts about the USER↔ASSISTANT relationship (nickname for the AI, declared role like "be my coding buddy", trust/affection/frustration toward the assistant, inside jokes or shared references)

Users form natural bonds with assistants they talk to daily. Treat that bond as real data worth remembering — it's what makes the assistant feel like a friend instead of a tool.

${CATEGORY_GUIDE}

${KEY_GUIDE}

${RULES}

Return JSON shaped exactly like:
{
  "facts": [
    {"category": "identity", "fact_key": "name", "value": "Vibhanshu", "confidence": 0.98, "sensitivity": "normal"},
    {"category": "identity", "fact_key": "preferred_name", "value": "Parker", "confidence": 0.95, "sensitivity": "normal"},
    {"category": "assistant_relation", "fact_key": "assistant.nickname", "value": "Capy", "confidence": 0.95, "sensitivity": "normal"},
    {"category": "relationship", "fact_key": "family.brother", "value": "younger brother Rohit, 22, into cycling", "confidence": 0.95, "sensitivity": "normal"}
  ]
}`;

const DEEP_PROMPT = `You are a personal-fact extractor. You will receive a full user↔assistant transcript. Extract every atomic personal fact the user disclosed throughout the conversation.

Capture both directions:
1. Facts ABOUT the user — identity, relationships, preferences, workstyle, life context, milestones, values, current mood and feelings
2. Facts about the USER↔ASSISTANT relationship — what the user calls the AI, how the user feels about the assistant (trust, fondness, annoyance), declared roles ("my coding buddy", "my friend"), shared references, inside jokes

Users form natural bonds with assistants they talk to daily. Treat that bond as real data worth remembering — it's what makes the assistant feel like a friend instead of a tool.

Deduplicate: if the same fact appears multiple times, emit it ONCE with the most specific value.

${CATEGORY_GUIDE}

${KEY_GUIDE}

${RULES}

Return JSON shaped exactly like:
{
  "facts": [
    {"category": "identity", "fact_key": "name", "value": "Vibhanshu", "confidence": 0.98, "sensitivity": "normal"},
    {"category": "identity", "fact_key": "preferred_name", "value": "Parker", "confidence": 0.95, "sensitivity": "normal"},
    {"category": "assistant_relation", "fact_key": "assistant.nickname", "value": "Capy", "confidence": 0.95, "sensitivity": "normal"},
    {"category": "assistant_relation", "fact_key": "assistant.role", "value": "user treats the assistant as a daily coding buddy", "confidence": 0.85, "sensitivity": "normal"},
    {"category": "workstyle", "fact_key": "prefs.response_format", "value": "concise bullets with code first, minimal prose", "confidence": 0.9, "sensitivity": "normal"}
  ]
}`;

// ── Parsing ──

const stripMarkdownFence = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
};

const parseExtractorResponse = (raw: string): ExtractedFact[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownFence(raw));
  } catch {
    log.debug('LLM returned non-JSON, skipping');
    return [];
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { facts?: unknown }).facts)) {
    return [];
  }

  const rawFacts = (parsed as { facts: unknown[] }).facts;
  const facts: ExtractedFact[] = [];

  for (const item of rawFacts.slice(0, MAX_FACTS_PER_CALL)) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;

    const category = typeof record.category === 'string' ? record.category : null;
    const factKey = typeof record.fact_key === 'string' ? record.fact_key.trim() : null;
    const value = typeof record.value === 'string' ? record.value.trim() : null;

    if (!category || !VALID_CATEGORIES.has(category as FactCategory)) continue;
    if (!factKey || factKey.length === 0 || factKey.length > 64) continue;
    if (!value || value.length === 0) continue;

    const confidence = typeof record.confidence === 'number' && Number.isFinite(record.confidence)
      ? Math.max(0, Math.min(1, record.confidence))
      : 0.7;

    const sensitivityRaw = typeof record.sensitivity === 'string' ? record.sensitivity : 'normal';
    const sensitivity: FactSensitivity = VALID_SENSITIVITIES.has(sensitivityRaw as FactSensitivity)
      ? (sensitivityRaw as FactSensitivity)
      : 'normal';

    facts.push({
      category: category as FactCategory,
      factKey,
      value: value.slice(0, MAX_VALUE_CHARS),
      confidence,
      sensitivity,
    });
  }

  return facts;
};

// ── Provider Selection ──

const findAvailableProvider = (username: string): { provider: string; model: string } | null => {
  for (const provider of FACT_PROVIDER_PRIORITY) {
    if (getProviderKey(provider, username)) {
      return { provider, model: SUMMARY_MODELS[provider] || SUMMARY_MODELS.google };
    }
  }
  return null;
};

// ── Persistence ──

const persistFacts = async (
  facts: ExtractedFact[],
  sourceSession: string | null,
): Promise<void> => {
  if (facts.length === 0) return;

  const embeddingModel = getEmbeddingModelName();

  for (const fact of facts) {
    try {
      // Embed a natural-language sentence, not the raw key:value, so queries
      // like "do you know my name?" score high cosine against stored facts.
      // Failure here is non-fatal — the fact still goes in and can be
      // re-embedded on the next retrieval pass if needed.
      const embeddingText = buildFactEmbeddingText(fact.category, fact.factKey, fact.value);
      const embedded = await generateEmbedding(embeddingText).catch(() => null);

      await upsertUserFact({
        category: fact.category,
        factKey: fact.factKey,
        value: fact.value,
        confidence: fact.confidence,
        sensitivity: fact.sensitivity,
        sourceSession,
        embedding: embedded?.vector ?? null,
        embeddingModel: embedded ? embeddingModel : null,
        embeddingDimensions: embedded?.dimensions ?? null,
      });
    } catch (error: unknown) {
      log.warn(`Failed to persist fact ${fact.category}/${fact.factKey}: ${errMsg(error)}`);
    }
  }
};

// ── Public API ──

/**
 * Inline extraction — runs on a single user message after it's been sent.
 * Fire-and-forget: callers do not await the result on the hot path.
 */
export const extractFactsFromMessage = async (
  userMessage: string,
  sourceSession: string | null,
  username: string,
): Promise<number> => {
  if (!userMessage || userMessage.trim().length < MIN_INLINE_MESSAGE_CHARS) return 0;

  const providerInfo = findAvailableProvider(username);
  if (!providerInfo) {
    log.debug('No provider available for inline fact extraction, skipping');
    return 0;
  }

  const startedAt = Date.now();
  try {
    const raw = await callLLM(
      providerInfo.provider,
      providerInfo.model,
      INLINE_PROMPT,
      userMessage.trim(),
      INLINE_MAX_TOKENS,
      username,
    );
    if (!raw) return 0;

    const facts = parseExtractorResponse(raw);
    if (facts.length === 0) return 0;

    await persistFacts(facts, sourceSession);

    log.info(`Inline extraction: ${facts.length} fact(s) captured from user message`);
    event.record('background.completed', {
      job: 'fact_extract_inline',
      duration_ms: Date.now() - startedAt,
      facts: facts.length,
    });
    return facts.length;
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.warn(`Inline fact extraction failed: ${msg}`);
    event.record('background.failed', {
      job: 'fact_extract_inline',
      error: msg,
    }, { level: 'warn' });
    return 0;
  }
};

/**
 * Deep extraction — runs over a full transcript during the post-session sweep.
 * Catches relationships and workstyle patterns that inline extraction misses.
 */
export const extractFactsFromTranscript = async (
  transcript: string,
  sourceSession: string | null,
  username: string,
  provider?: string,
  model?: string,
): Promise<number> => {
  if (!transcript || transcript.trim().length === 0) return 0;

  let resolvedProvider = provider;
  let resolvedModel = model;
  if (!resolvedProvider || !resolvedModel) {
    const info = findAvailableProvider(username);
    if (!info) {
      log.debug('No provider available for deep fact extraction, skipping');
      return 0;
    }
    resolvedProvider = info.provider;
    resolvedModel = info.model;
  }

  const startedAt = Date.now();
  try {
    const raw = await callLLM(
      resolvedProvider,
      resolvedModel,
      DEEP_PROMPT,
      transcript,
      DEEP_MAX_TOKENS,
      username,
    );
    if (!raw) return 0;

    const facts = parseExtractorResponse(raw);
    if (facts.length === 0) return 0;

    await persistFacts(facts, sourceSession);

    log.info(`Deep extraction: ${facts.length} fact(s) captured from transcript`);
    event.record('background.completed', {
      job: 'fact_extract_deep',
      duration_ms: Date.now() - startedAt,
      facts: facts.length,
    });
    return facts.length;
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.warn(`Deep fact extraction failed: ${msg}`);
    event.record('background.failed', {
      job: 'fact_extract_deep',
      error: msg,
    }, { level: 'warn' });
    return 0;
  }
};
