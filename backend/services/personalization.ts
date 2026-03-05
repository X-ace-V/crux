// services/personalization.ts
// Generates a consolidated personalization profile from daily summary user patterns.
// Triggered on day-change (when a summary is written for a past date) and on startup staleness check.

import fs from 'fs';
import path from 'path';
import { DAILY_SUMMARIES_DIR, PERSONALIZED_PROFILE_PATH } from '../config.js';
import { callLLM, parseMdFile, SUMMARY_MODELS } from './dailySummary.js';
import { getProviderKey } from './apiKeys.js';

// ============================================
// In-flight guard
// ============================================

let generationInFlight = false;

// ============================================
// LLM consolidation prompt
// ============================================

// Used when no existing profile exists — bootstrap from all available patterns
const BOOTSTRAP_PROMPT = `You are a user behavior analyst. Given raw behavioral observations collected over multiple days,
produce a structured personalization profile. Deduplicate similar observations, weigh by frequency,
and produce actionable guidance for an AI assistant.

Output format (Markdown):
# User Personalization Profile
## Communication Style
- How the user communicates (concise vs verbose, formal vs casual, etc.)
## Response Preferences
- How the user wants answers (detail level, code vs explanation, etc.)
## Domain Interests
- What the user typically works on
## Interaction Patterns
- How the user interacts with the assistant (iterative, one-shot, etc.)
## Key Guidelines
- Top 3-5 actionable rules for responding to this user`;

// Used when an existing profile exists — progressively refine it with new observations
const PROGRESSIVE_PROMPT = `You are a user behavior analyst maintaining a living personalization profile.
You will receive:
1. The CURRENT profile — the established understanding of this user
2. NEW observations — fresh behavioral data from recent sessions

Your job:
- Compare new observations against the current profile
- Reinforce patterns that appear again (increase confidence)
- Add genuinely new patterns not yet captured
- Soften or remove patterns contradicted by new evidence
- Keep the profile stable — don't rewrite sections that haven't changed
- Preserve depth and detail from the current profile; never regress to a shallower version

Output the UPDATED profile in the same Markdown format:
# User Personalization Profile
## Communication Style
## Response Preferences
## Domain Interests
## Interaction Patterns
## Key Guidelines`;

// ============================================
// Core generation
// ============================================

/**
 * Extract dated pattern blocks from daily summary files.
 * Returns an array like: ["[2026-03-03]\n- pattern1\n- pattern2", ...]
 */
const extractPatterns = (files: string[]): string[] => {
  const patterns: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(path.join(DAILY_SUMMARIES_DIR, file), 'utf-8');
    const sections = parseMdFile(content);

    if (sections.patterns.trim()) {
      const date = file.replace('.md', '');
      const bullets = sections.patterns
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

export const generatePersonalizedProfile = async (
  provider: string,
  model: string,
): Promise<void> => {
  if (generationInFlight) {
    console.log('[PERSONALIZATION] Generation already in flight, skipping');
    return;
  }
  generationInFlight = true;

  try {
    console.log('[PERSONALIZATION] Starting profile generation...');

    // 1. Read all daily summary files
    if (!fs.existsSync(DAILY_SUMMARIES_DIR)) {
      console.log('[PERSONALIZATION] No daily summaries directory, skipping');
      return;
    }

    const files = fs.readdirSync(DAILY_SUMMARIES_DIR)
      .filter(f => f.endsWith('.md'))
      .sort();

    if (files.length === 0) {
      console.log('[PERSONALIZATION] No daily summary files found, skipping');
      return;
    }

    // 2. Check if an existing profile exists — determines bootstrap vs progressive
    const existingProfile = fs.existsSync(PERSONALIZED_PROFILE_PATH)
      ? fs.readFileSync(PERSONALIZED_PROFILE_PATH, 'utf-8').trim()
      : '';

    let systemPrompt: string;
    let userContent: string;

    if (!existingProfile || existingProfile.length < 100) {
      // ── Bootstrap mode: no usable profile yet, use ALL patterns ──
      const allPatterns = extractPatterns(files);

      if (allPatterns.length === 0) {
        console.log('[PERSONALIZATION] No user patterns found in any daily summary, skipping');
        return;
      }

      console.log(`[PERSONALIZATION] Bootstrap mode — collecting patterns from ${allPatterns.length} day(s)`);
      systemPrompt = BOOTSTRAP_PROMPT;
      userContent = `Here are the raw behavioral observations collected over ${allPatterns.length} day(s):\n\n${allPatterns.join('\n\n')}`;
    } else {
      // ── Progressive mode: refine existing profile with new patterns ──
      const allPatterns = extractPatterns(files);

      if (allPatterns.length === 0) {
        console.log('[PERSONALIZATION] No new user patterns found, skipping');
        return;
      }

      console.log(`[PERSONALIZATION] Progressive mode — refining profile with patterns from ${allPatterns.length} day(s)`);
      systemPrompt = PROGRESSIVE_PROMPT;
      userContent = `## CURRENT PROFILE\n\n${existingProfile}\n\n---\n\n## NEW OBSERVATIONS\n\n${allPatterns.join('\n\n')}`;
    }

    // 3. Call LLM
    const result = await callLLM(provider, model, systemPrompt, userContent);

    if (!result) {
      console.error('[PERSONALIZATION] LLM returned null, profile not updated');
      return;
    }

    // 4. Safety: only overwrite if the new profile is at least as substantial
    if (existingProfile && result.length < existingProfile.length * 0.5) {
      console.warn(`[PERSONALIZATION] New profile (${result.length} chars) is much shorter than existing (${existingProfile.length} chars), keeping existing`);
      return;
    }

    // 5. Write to personalized.md
    fs.writeFileSync(PERSONALIZED_PROFILE_PATH, result, 'utf-8');
    console.log(`[PERSONALIZATION] Profile written to ${PERSONALIZED_PROFILE_PATH} (${result.length} chars)`);
  } catch (err) {
    console.error('[PERSONALIZATION] Error generating profile:', err);
  } finally {
    generationInFlight = false;
  }
};

// ============================================
// Staleness check + trigger
// ============================================

/**
 * Find an available provider/model for LLM calls.
 * Falls back through known providers to find one with a configured API key.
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
 * Check if personalized.md is stale (missing or older than latest daily summary)
 * and regenerate if needed. Called from two places:
 *   1. After mergeSummaryIntoDay() — with provider/model from the session
 *   2. On server startup — discovers provider/model automatically
 */
export const checkAndGeneratePersonalization = async (
  provider?: string,
  model?: string,
): Promise<void> => {
  try {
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
    const latestMtime = fs.statSync(latestFile).mtimeMs;

    // Check personalized.md staleness
    let profileMtime = 0;
    if (fs.existsSync(PERSONALIZED_PROFILE_PATH)) {
      profileMtime = fs.statSync(PERSONALIZED_PROFILE_PATH).mtimeMs;
    }

    if (profileMtime >= latestMtime) {
      console.log('[PERSONALIZATION] Profile is up to date, skipping');
      return;
    }

    console.log('[PERSONALIZATION] Profile is stale or missing, regenerating...');
    await generatePersonalizedProfile(resolvedProvider, resolvedModel);
  } catch (err) {
    console.error('[PERSONALIZATION] Staleness check failed:', err);
  }
};
