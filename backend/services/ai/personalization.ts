// services/personalization.ts
// Generates split personalization profiles (workstyle + personal-contents) from daily summary patterns.
// Triggered on day-change (when a summary is written for a past date) and on startup staleness check.

import fs from 'fs';
import path from 'path';
import {
  DAILY_SUMMARIES_DIR,
  LEGACY_PERSONALIZED_PROFILE_PATH,
  PROFILES_DIR,
  WORKSTYLE_PROFILE_PATH,
  PERSONAL_CONTENTS_PROFILE_PATH,
} from '../../config.js';
import { callLLM, parseMdFile, SUMMARY_MODELS } from './dailySummary.js';
import { getProviderKey } from '../storage/apiKeys.js';

// ============================================
// Per-profile in-flight guards
// ============================================

const inFlight = new Set<string>();

// ============================================
// Profile configurations
// ============================================

interface ProfileConfig {
  name: string;
  filePath: string;
  sectionKey: 'workstylePatterns' | 'personalPatterns';
  maxTokens: number;
  bootstrapThreshold: number; // profile < this many chars → bootstrap mode
  bootstrapPrompt: string;
  progressivePrompt: string;
}

const WORKSTYLE_BOOTSTRAP_PROMPT = `You are a user behavior analyst. Given raw behavioral observations collected over multiple days,
produce a structured workstyle profile. Deduplicate similar observations, weigh by frequency,
and produce actionable guidance for an AI assistant.

IMPORTANT — Focus ONLY on how the user interacts with the assistant:
- Communication style, tone, verbosity preferences
- How they phrase requests (declarative, questioning, iterative)
- What domains/technologies they work with
- How they want responses structured (code-first, explanation-first, visual)
- Workflow patterns (iterative refinement, one-shot, exploratory)
- Tool preferences and coding conventions

EXCLUDE all personal life details — do NOT record:
- Family structure, relationships, personal demographics
- Food preferences, travel plans, hobbies unrelated to work
- Any private/sensitive information from conversation content

Output format (Markdown):
# Workstyle Profile
## Communication Style
- How the user communicates (concise vs verbose, formal vs casual, etc.)
## Response Preferences
- How the user wants answers (detail level, code vs explanation, etc.)
## Interaction Patterns
- How the user interacts with the assistant (iterative, one-shot, etc.)
## Key Guidelines
- Top 3-5 actionable rules for responding to this user`;

const WORKSTYLE_PROGRESSIVE_PROMPT = `You are a user behavior analyst maintaining a living workstyle profile.
You will receive:
1. The CURRENT profile — the established understanding of this user's work style
2. NEW observations — fresh behavioral data from the most recent day

Your job:
- Compare new observations against the current profile
- Reinforce patterns that appear again (increase confidence)
- Add genuinely new patterns not yet captured
- Soften or remove patterns contradicted by new evidence
- Keep the profile stable — don't rewrite sections that haven't changed
- Preserve depth and detail from the current profile; never regress to a shallower version

Focus ONLY on work interaction patterns. Exclude personal life details.

Output the UPDATED profile in the same Markdown format:
# Workstyle Profile
## Communication Style
## Response Preferences
## Interaction Patterns
## Key Guidelines`;

const PERSONAL_BOOTSTRAP_PROMPT = `You are a user behavior analyst. Given raw observations about a user's personal attributes,
produce a structured personal-contents profile capturing stable personal characteristics.

Focus on STABLE personal attributes:
- Domain interests and expertise areas
- Hobbies and creative pursuits
- Routine preferences (work hours, environment)
- Technology preferences and tools

EXCLUDE transient or sensitive details:
- Life events, family details, travel plans
- Relationship information, demographics
- Health or financial information

If the observations contain nothing relevant, output:
# Personal Contents Profile
(No stable personal attributes observed yet.)

Output format (Markdown):
# Personal Contents Profile
## Domain Interests
- What the user is interested in or works on
## Hobbies & Pursuits
- Non-work interests and activities
## Routine & Preferences
- Stable routine patterns and environment preferences`;

const PERSONAL_PROGRESSIVE_PROMPT = `You are a user behavior analyst maintaining a living personal-contents profile.
You will receive:
1. The CURRENT profile — the established understanding of this user's personal attributes
2. NEW observations — fresh data from the most recent day

Your job:
- Compare new observations against the current profile
- Add genuinely new stable personal attributes
- Reinforce attributes that appear again
- Keep the profile stable — don't rewrite sections that haven't changed
- If nothing new or relevant is found, return the profile UNCHANGED

Focus ONLY on stable personal attributes (domain interests, hobbies, routine).
EXCLUDE life events, family details, travel plans, sensitive information.

Output the UPDATED profile in the same Markdown format:
# Personal Contents Profile
## Domain Interests
## Hobbies & Pursuits
## Routine & Preferences`;

const PROFILES: ProfileConfig[] = [
  {
    name: 'workstyle',
    filePath: WORKSTYLE_PROFILE_PATH,
    sectionKey: 'workstylePatterns',
    maxTokens: 3072,
    bootstrapThreshold: 200,
    bootstrapPrompt: WORKSTYLE_BOOTSTRAP_PROMPT,
    progressivePrompt: WORKSTYLE_PROGRESSIVE_PROMPT,
  },
  {
    name: 'personal-contents',
    filePath: PERSONAL_CONTENTS_PROFILE_PATH,
    sectionKey: 'personalPatterns',
    maxTokens: 2048,
    bootstrapThreshold: 200,
    bootstrapPrompt: PERSONAL_BOOTSTRAP_PROMPT,
    progressivePrompt: PERSONAL_PROGRESSIVE_PROMPT,
  },
];

// ============================================
// Legacy migration
// ============================================

/**
 * One-time migration: copy old personalized.md → workstyle.md
 * Only runs if legacy file exists and workstyle.md does not.
 */
const migrateLegacyProfile = (): void => {
  try {
    if (
      fs.existsSync(LEGACY_PERSONALIZED_PROFILE_PATH) &&
      !fs.existsSync(WORKSTYLE_PROFILE_PATH)
    ) {
      // Ensure profiles directory exists
      if (!fs.existsSync(PROFILES_DIR)) {
        fs.mkdirSync(PROFILES_DIR, { recursive: true });
      }

      const legacyContent = fs.readFileSync(LEGACY_PERSONALIZED_PROFILE_PATH, 'utf-8').trim();
      if (legacyContent.length > 0) {
        fs.writeFileSync(WORKSTYLE_PROFILE_PATH, legacyContent, 'utf-8');
        // Remove legacy file so it doesn't sit around as a duplicate
        fs.renameSync(LEGACY_PERSONALIZED_PROFILE_PATH, LEGACY_PERSONALIZED_PROFILE_PATH + '.bak');
        console.log('[PERSONALIZATION] Migrated legacy personalized.md → profiles/workstyle.md (old file renamed to .bak)');
      }
    }
  } catch (err) {
    console.error('[PERSONALIZATION] Legacy migration failed:', err);
  }
};

// ============================================
// Pattern extraction
// ============================================

/**
 * Extract dated pattern blocks from daily summary files for a specific section.
 * Returns an array like: ["[2026-03-03]\n- pattern1\n- pattern2", ...]
 */
const extractPatternsForSection = (
  files: string[],
  sectionKey: 'workstylePatterns' | 'personalPatterns',
): string[] => {
  const patterns: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(path.join(DAILY_SUMMARIES_DIR, file), 'utf-8');
    const sections = parseMdFile(content);

    const sectionContent = sections[sectionKey].trim();
    if (sectionContent) {
      const date = file.replace('.md', '');
      const bullets = sectionContent
        .split('\n')
        .map(l => l.trim())
        .filter(l => l.startsWith('- '))
        .map(l => l.slice(2).trim())
        .filter(Boolean);

      if (bullets.length > 0) {
        patterns.push(`[${date}]\n${bullets.map(b => `- ${b}`).join('\n')}`);
      }
    }
  }
  return patterns;
};

// ============================================
// Two-stage chunked summarization
// ============================================

/** Max characters of pattern text per chunk to keep each LLM call well within limits */
const CHUNK_CHAR_LIMIT = 4000;

/**
 * Split an array of dated pattern blocks into chunks that stay under CHUNK_CHAR_LIMIT.
 * Each chunk is a string ready to be sent to the LLM.
 */
const chunkPatterns = (patterns: string[]): string[] => {
  const chunks: string[] = [];
  let current = '';

  for (const block of patterns) {
    // If adding this block would exceed the limit, flush the current chunk
    if (current.length > 0 && current.length + block.length + 2 > CHUNK_CHAR_LIMIT) {
      chunks.push(current);
      current = '';
    }
    current += (current ? '\n\n' : '') + block;
  }

  // Flush remaining
  if (current) {
    chunks.push(current);
  }

  return chunks;
};

const MERGE_PROMPT = `You are a profile synthesizer. You will receive multiple partial profile summaries generated from different time periods.
Your job is to merge them into a single, cohesive, deduplicated profile.

Rules:
- Combine overlapping observations — if multiple chunks mention the same pattern, state it once with higher confidence
- Preserve unique observations from each chunk
- Resolve contradictions by favoring the more recent observations (later chunks)
- Maintain the exact same Markdown section structure as the input profiles
- The final profile should be comprehensive but not redundant
- Output ONLY the merged profile in Markdown, no commentary`;

/**
 * Two-stage bootstrap: chunk patterns → summarize each chunk → merge chunk summaries.
 * Falls back to single-call if all patterns fit in one chunk.
 */
const chunkedBootstrap = async (
  profile: ProfileConfig,
  allPatterns: string[],
  provider: string,
  model: string,
): Promise<string | null> => {
  const chunks = chunkPatterns(allPatterns);

  if (chunks.length === 1) {
    // Everything fits in one chunk — single-call (no merge needed)
    console.log(`[PERSONALIZATION] Bootstrap ${profile.name} — single chunk (${chunks[0].length} chars)`);
    const userContent = `Here are the raw observations collected over ${allPatterns.length} day(s):\n\n${chunks[0]}`;
    return callLLM(provider, model, profile.bootstrapPrompt, userContent, profile.maxTokens);
  }

  // ── Stage 1: Summarize each chunk independently ──
  console.log(`[PERSONALIZATION] Bootstrap ${profile.name} — ${chunks.length} chunks (two-stage)`);
  const chunkSummaries: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    console.log(`[PERSONALIZATION] ${profile.name} chunk ${i + 1}/${chunks.length} (${chunks[i].length} chars)`);
    const userContent = `Here are the raw observations (batch ${i + 1} of ${chunks.length}):\n\n${chunks[i]}`;
    const summary = await callLLM(provider, model, profile.bootstrapPrompt, userContent, profile.maxTokens);

    if (summary) {
      chunkSummaries.push(summary);
    } else {
      console.warn(`[PERSONALIZATION] ${profile.name} chunk ${i + 1} returned null, skipping`);
    }
  }

  if (chunkSummaries.length === 0) {
    console.error(`[PERSONALIZATION] All chunks returned null for ${profile.name}`);
    return null;
  }

  if (chunkSummaries.length === 1) {
    // Only one chunk produced output — no merge needed
    return chunkSummaries[0];
  }

  // ── Stage 2: Merge chunk summaries into final profile ──
  console.log(`[PERSONALIZATION] ${profile.name} merging ${chunkSummaries.length} chunk summaries`);
  const mergeInput = chunkSummaries
    .map((s, i) => `--- Partial Profile ${i + 1} ---\n${s}`)
    .join('\n\n');

  return callLLM(provider, model, MERGE_PROMPT, mergeInput, profile.maxTokens);
};

// ============================================
// Single-profile generation
// ============================================

const generateSingleProfile = async (
  profile: ProfileConfig,
  provider: string,
  model: string,
): Promise<void> => {
  // Per-profile in-flight guard
  if (inFlight.has(profile.name)) {
    console.log(`[PERSONALIZATION] ${profile.name} generation already in flight, skipping`);
    return;
  }
  inFlight.add(profile.name);

  try {
    console.log(`[PERSONALIZATION] Starting ${profile.name} profile generation...`);

    if (!fs.existsSync(DAILY_SUMMARIES_DIR)) {
      console.log(`[PERSONALIZATION] No daily summaries directory, skipping ${profile.name}`);
      return;
    }

    const allFiles = fs.readdirSync(DAILY_SUMMARIES_DIR)
      .filter(f => f.endsWith('.md'))
      .sort();

    if (allFiles.length === 0) {
      console.log(`[PERSONALIZATION] No daily summary files found, skipping ${profile.name}`);
      return;
    }

    // Check existing profile
    const existingProfile = fs.existsSync(profile.filePath)
      ? fs.readFileSync(profile.filePath, 'utf-8').trim()
      : '';

    let result: string | null;

    if (!existingProfile || existingProfile.length < profile.bootstrapThreshold) {
      // ── Bootstrap mode: no usable profile, use ALL summaries (chunked) ──
      const allPatterns = extractPatternsForSection(allFiles, profile.sectionKey);

      if (allPatterns.length === 0) {
        console.log(`[PERSONALIZATION] No ${profile.sectionKey} found in any daily summary, skipping`);
        return;
      }

      console.log(`[PERSONALIZATION] Bootstrap ${profile.name} — patterns from ${allPatterns.length} day(s)`);
      result = await chunkedBootstrap(profile, allPatterns, provider, model);
    } else {
      // ── Progressive mode: only use LATEST day's summary ──
      const latestFile = allFiles[allFiles.length - 1];
      const latestPatterns = extractPatternsForSection([latestFile], profile.sectionKey);

      if (latestPatterns.length === 0) {
        console.log(`[PERSONALIZATION] No new ${profile.sectionKey} in latest day, skipping ${profile.name}`);
        return;
      }

      console.log(`[PERSONALIZATION] Progressive ${profile.name} — comparing latest day against existing profile`);
      const systemPrompt = profile.progressivePrompt;
      const userContent = `## CURRENT PROFILE\n\n${existingProfile}\n\n---\n\n## NEW OBSERVATIONS\n\n${latestPatterns.join('\n\n')}`;
      result = await callLLM(provider, model, systemPrompt, userContent, profile.maxTokens);
    }

    if (!result) {
      console.error(`[PERSONALIZATION] LLM returned null for ${profile.name}, profile not updated`);
      return;
    }

    // Safety: only overwrite if new profile is at least 50% as long
    if (existingProfile && result.length < existingProfile.length * 0.5) {
      console.warn(
        `[PERSONALIZATION] New ${profile.name} (${result.length} chars) much shorter than existing (${existingProfile.length} chars), keeping existing`,
      );
      return;
    }

    // Ensure profiles directory exists
    if (!fs.existsSync(PROFILES_DIR)) {
      fs.mkdirSync(PROFILES_DIR, { recursive: true });
    }

    fs.writeFileSync(profile.filePath, result, 'utf-8');
    console.log(`[PERSONALIZATION] ${profile.name} profile written (${result.length} chars)`);
  } catch (err) {
    console.error(`[PERSONALIZATION] Error generating ${profile.name} profile:`, err);
  } finally {
    inFlight.delete(profile.name);
  }
};

// ============================================
// Staleness check + trigger
// ============================================

/**
 * Find an available provider/model for LLM calls.
 */
const findAvailableProvider = (): { provider: string; model: string } | null => {
  const providers = ['google', 'openai', 'anthropic', 'deepseek', 'grok', 'qwen'];
  for (const p of providers) {
    if (getProviderKey(p)) {
      return { provider: p, model: SUMMARY_MODELS[p] || 'gemini-2.5-flash' };
    }
  }
  return null;
};

/**
 * Check if profiles are stale and regenerate if needed.
 * Called from:
 *   1. After mergeSummaryIntoDay() for past-date summaries
 *   2. On server startup
 */
export const checkAndGeneratePersonalization = async (
  provider?: string,
  model?: string,
): Promise<void> => {
  try {
    // One-time legacy migration
    migrateLegacyProfile();

    // Determine provider/model if not supplied
    let resolvedProvider = provider;
    let resolvedModel = model;

    if (!resolvedProvider || !resolvedModel) {
      const available = findAvailableProvider();
      if (!available) {
        console.log('[PERSONALIZATION] No API key available for any provider, skipping');
        return;
      }
      resolvedProvider = available.provider;
      resolvedModel = available.model;
    }

    // Check if daily summaries directory exists
    if (!fs.existsSync(DAILY_SUMMARIES_DIR)) {
      return;
    }

    // Find the latest daily summary file
    const files = fs.readdirSync(DAILY_SUMMARIES_DIR)
      .filter(f => f.endsWith('.md'))
      .sort();

    if (files.length === 0) {
      return;
    }

    const latestFile = path.join(DAILY_SUMMARIES_DIR, files[files.length - 1]);
    const latestSummaryMtime = fs.statSync(latestFile).mtimeMs;

    // Generate each profile if stale
    for (const profile of PROFILES) {
      let profileMtime = 0;
      if (fs.existsSync(profile.filePath)) {
        profileMtime = fs.statSync(profile.filePath).mtimeMs;
      }

      if (profileMtime >= latestSummaryMtime) {
        console.log(`[PERSONALIZATION] ${profile.name} profile is up to date, skipping`);
        continue;
      }

      await generateSingleProfile(profile, resolvedProvider, resolvedModel);
    }
  } catch (err) {
    console.error('[PERSONALIZATION] Staleness check failed:', err);
  }
};
