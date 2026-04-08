// services/ai/personalization.ts
// Workstyle and personal-content profiles are derived from daily summaries and refreshed when new summary files land.

import fs from 'fs';
import path from 'path';
import { getUserPaths } from '../../config.js';
import { callLLM, parseMdFile, SUMMARY_MODELS } from './dailySummary.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { createLogger } from '../../utils/logger.js';
import { event } from '../analytics/index.js';

const log = createLogger('PERSONALIZATION');

// ── Limits ──

const CHUNK_CHAR_LIMIT = 4000;
const PROFILE_MIN_LENGTH_RATIO = 0.5;
const PROFILE_PROVIDER_PRIORITY = ['google', 'openai', 'anthropic', 'deepseek', 'grok', 'qwen'] as const;

// ── In-Flight Guards ──

const inFlightProfiles = new Set<string>();

// ── Path Resolution ──

interface ProfilePaths {
  dailySummariesDir: string;
  profilesDir: string;
  workstyleProfilePath: string;
  personalContentsProfilePath: string;
}

const resolveProfilePaths = (username?: string | null) => {
  if (!username) throw new Error('username is required for per-user storage');
  const userPaths = getUserPaths(username);
  return {
    dailySummariesDir: userPaths.dailySummariesDir,
    profilesDir: userPaths.profilesDir,
    workstyleProfilePath: userPaths.workstyleProfilePath,
    personalContentsProfilePath: userPaths.personalContentsProfilePath,
  };
};

type ProfileName = 'workstyle' | 'personal-contents';
type ProfileSectionKey = 'workstylePatterns' | 'personalPatterns';

const getProfileFilePath = (profileName: ProfileName, profilePaths: ProfilePaths): string => {
  return profileName === 'workstyle'
    ? profilePaths.workstyleProfilePath
    : profilePaths.personalContentsProfilePath;
};

const listDailySummaryFiles = (dailySummariesDir: string): string[] => {
  if (!fs.existsSync(dailySummariesDir)) {
    return [];
  }

  return fs.readdirSync(dailySummariesDir)
    .filter((fileName) => fileName.endsWith('.md'))
    .sort();
};

// ── Profile Configuration ──

interface ProfileConfig {
  name: ProfileName;
  sectionKey: ProfileSectionKey;
  maxTokens: number;
  bootstrapThreshold: number;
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
    sectionKey: 'workstylePatterns',
    maxTokens: 3072,
    bootstrapThreshold: 200,
    bootstrapPrompt: WORKSTYLE_BOOTSTRAP_PROMPT,
    progressivePrompt: WORKSTYLE_PROGRESSIVE_PROMPT,
  },
  {
    name: 'personal-contents',
    sectionKey: 'personalPatterns',
    maxTokens: 2048,
    bootstrapThreshold: 200,
    bootstrapPrompt: PERSONAL_BOOTSTRAP_PROMPT,
    progressivePrompt: PERSONAL_PROGRESSIVE_PROMPT,
  },
];

// ── Pattern Extraction ──

const extractPatternsForSection = (
  files: string[],
  sectionKey: ProfileSectionKey,
  summariesDir: string,
): string[] => {
  const patternBlocks: string[] = [];

  for (const fileName of files) {
    const summaryContent = fs.readFileSync(path.join(summariesDir, fileName), 'utf-8');
    const summarySections = parseMdFile(summaryContent);
    const sectionContent = summarySections[sectionKey].trim();

    if (sectionContent) {
      const summaryDate = fileName.replace('.md', '');
      const bulletItems = sectionContent
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('- '))
        .map((line) => line.slice(2).trim())
        .filter(Boolean);

      if (bulletItems.length > 0) {
        patternBlocks.push(`[${summaryDate}]\n${bulletItems.map((item) => `- ${item}`).join('\n')}`);
      }
    }
  }

  return patternBlocks;
};

// ── Chunked Summarization ──

const chunkPatterns = (patterns: string[]): string[] => {
  const patternChunks: string[] = [];
  let currentChunk = '';

  for (const patternBlock of patterns) {
    const wouldExceedChunkLimit = currentChunk.length > 0
      && currentChunk.length + patternBlock.length + 2 > CHUNK_CHAR_LIMIT;

    if (wouldExceedChunkLimit) {
      patternChunks.push(currentChunk);
      currentChunk = '';
    }

    currentChunk += (currentChunk ? '\n\n' : '') + patternBlock;
  }

  if (currentChunk) {
    patternChunks.push(currentChunk);
  }

  return patternChunks;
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

const buildBootstrapUserContent = (dayCount: number, patternChunk: string): string => {
  return `Here are the raw observations collected over ${dayCount} day(s):\n\n${patternChunk}`;
};

const buildChunkBatchUserContent = (chunkIndex: number, chunkCount: number, patternChunk: string): string => {
  return `Here are the raw observations (batch ${chunkIndex} of ${chunkCount}):\n\n${patternChunk}`;
};

const buildProgressiveUserContent = (existingProfile: string, latestPatterns: string[]): string => {
  return `## CURRENT PROFILE\n\n${existingProfile}\n\n---\n\n## NEW OBSERVATIONS\n\n${latestPatterns.join('\n\n')}`;
};

const chunkedBootstrap = async (
  profile: ProfileConfig,
  allPatterns: string[],
  provider: string,
  model: string,
  username?: string | null,
): Promise<string | null> => {
  const patternChunks = chunkPatterns(allPatterns);

  if (patternChunks.length === 1) {
    const singleChunk = patternChunks[0];
    log.debug(`Bootstrap ${profile.name} — single chunk (${singleChunk.length} chars)`);
    return callLLM(
      provider,
      model,
      profile.bootstrapPrompt,
      buildBootstrapUserContent(allPatterns.length, singleChunk),
      profile.maxTokens,
      username,
    );
  }

  log.info(`Bootstrap ${profile.name} — ${patternChunks.length} chunks (two-stage)`);
  const chunkSummaries: string[] = [];

  for (let index = 0; index < patternChunks.length; index++) {
    const chunkNumber = index + 1;
    const chunkContent = patternChunks[index];

    log.debug(`${profile.name} chunk ${chunkNumber}/${patternChunks.length} (${chunkContent.length} chars)`);
    const summary = await callLLM(
      provider,
      model,
      profile.bootstrapPrompt,
      buildChunkBatchUserContent(chunkNumber, patternChunks.length, chunkContent),
      profile.maxTokens,
      username,
    );

    if (summary) {
      chunkSummaries.push(summary);
    } else {
      log.warn(`${profile.name} chunk ${chunkNumber} returned null, skipping`);
    }
  }

  if (chunkSummaries.length === 0) {
    log.error(`All chunks returned null for ${profile.name}`);
    return null;
  }

  if (chunkSummaries.length === 1) {
    return chunkSummaries[0];
  }

  log.debug(`${profile.name} merging ${chunkSummaries.length} chunk summaries`);
  const mergeInput = chunkSummaries
    .map((summary, index) => `--- Partial Profile ${index + 1} ---\n${summary}`)
    .join('\n\n');

  return callLLM(provider, model, MERGE_PROMPT, mergeInput, profile.maxTokens, username);
};

// ── Profile Generation ──

const generateSingleProfile = async (
  profile: ProfileConfig,
  provider: string,
  model: string,
  username?: string | null,
): Promise<void> => {
  const profileGuardKey = username ? `${profile.name}:${username}` : profile.name;
  if (inFlightProfiles.has(profileGuardKey)) {
    log.debug(`${profile.name} generation already in flight, skipping`);
    return;
  }
  inFlightProfiles.add(profileGuardKey);

  const profilePaths = resolveProfilePaths(username);
  const profileFilePath = getProfileFilePath(profile.name, profilePaths);

  const startedAt = Date.now();
  try {
    log.debug(`Starting ${profile.name} profile generation...`);

    if (!fs.existsSync(profilePaths.dailySummariesDir)) {
      log.debug(`No daily summaries directory, skipping ${profile.name}`);
      return;
    }

    const dailySummaryFiles = listDailySummaryFiles(profilePaths.dailySummariesDir);
    if (dailySummaryFiles.length === 0) {
      log.debug(`No daily summary files found, skipping ${profile.name}`);
      return;
    }

    const existingProfile = fs.existsSync(profileFilePath)
      ? fs.readFileSync(profileFilePath, 'utf-8').trim()
      : '';

    let nextProfileContent: string | null;

    if (!existingProfile || existingProfile.length < profile.bootstrapThreshold) {
      const allPatterns = extractPatternsForSection(dailySummaryFiles, profile.sectionKey, profilePaths.dailySummariesDir);

      if (allPatterns.length === 0) {
        log.debug(`No ${profile.sectionKey} found in any daily summary, skipping`);
        return;
      }

      log.info(`Bootstrap ${profile.name} — patterns from ${allPatterns.length} day(s)`);
      nextProfileContent = await chunkedBootstrap(profile, allPatterns, provider, model, username);
    } else {
      const latestFile = dailySummaryFiles[dailySummaryFiles.length - 1];
      const latestPatterns = extractPatternsForSection([latestFile], profile.sectionKey, profilePaths.dailySummariesDir);

      if (latestPatterns.length === 0) {
        log.debug(`No new ${profile.sectionKey} in latest day, skipping ${profile.name}`);
        return;
      }

      log.info(`Progressive ${profile.name} — comparing latest day against existing profile`);
      nextProfileContent = await callLLM(
        provider,
        model,
        profile.progressivePrompt,
        buildProgressiveUserContent(existingProfile, latestPatterns),
        profile.maxTokens,
        username,
      );
    }

    if (!nextProfileContent) {
      log.error(`LLM returned null for ${profile.name}, profile not updated`);
      return;
    }

    if (existingProfile && nextProfileContent.length < existingProfile.length * PROFILE_MIN_LENGTH_RATIO) {
      log.warn(
        `New ${profile.name} (${nextProfileContent.length} chars) much shorter than existing (${existingProfile.length} chars), keeping existing`,
      );
      return;
    }

    if (!fs.existsSync(profilePaths.profilesDir)) {
      fs.mkdirSync(profilePaths.profilesDir, { recursive: true });
    }

    fs.writeFileSync(profileFilePath, nextProfileContent, 'utf-8');
    log.debug(`${profile.name} profile written (${nextProfileContent.length} chars)`);
    event.record('background.completed', {
      job: 'personalization',
      profile: profile.name,
      duration_ms: Date.now() - startedAt,
      bytes_written: nextProfileContent.length,
    });
  } catch (error: unknown) {
    log.error(`Error generating ${profile.name} profile:`, error);
    event.record('background.failed', {
      job: 'personalization',
      profile: profile.name,
      error: (error as Error)?.message || String(error),
    }, { level: 'error' });
  } finally {
    inFlightProfiles.delete(profileGuardKey);
  }
};

// ── Provider Selection ──

const findAvailableProvider = (username?: string | null): { provider: string; model: string } | null => {
  for (const provider of PROFILE_PROVIDER_PRIORITY) {
    if (getProviderKey(provider, username || undefined)) {
      return { provider, model: SUMMARY_MODELS[provider] || 'gemini-2.5-flash' };
    }
  }
  return null;
};

// ── Staleness Checks ──

export const checkAndGeneratePersonalization = async (
  provider?: string,
  model?: string,
  username?: string | null,
): Promise<void> => {
  try {
    const profilePaths = resolveProfilePaths(username);

    let resolvedProvider = provider;
    let resolvedModel = model;

    if (!resolvedProvider || !resolvedModel) {
      const availableProvider = findAvailableProvider(username);
      if (!availableProvider) {
        log.debug('No API key available for any provider, skipping');
        return;
      }
      resolvedProvider = availableProvider.provider;
      resolvedModel = availableProvider.model;
    }

    if (!fs.existsSync(profilePaths.dailySummariesDir)) {
      return;
    }

    const dailySummaryFiles = listDailySummaryFiles(profilePaths.dailySummariesDir);
    if (dailySummaryFiles.length === 0) {
      return;
    }

    const latestFile = path.join(profilePaths.dailySummariesDir, dailySummaryFiles[dailySummaryFiles.length - 1]);
    const latestSummaryMtime = fs.statSync(latestFile).mtimeMs;

    for (const profile of PROFILES) {
      const profileFilePath = getProfileFilePath(profile.name, profilePaths);

      let profileMtime = 0;
      if (fs.existsSync(profileFilePath)) {
        profileMtime = fs.statSync(profileFilePath).mtimeMs;
      }

      if (profileMtime >= latestSummaryMtime) {
        log.debug(`${profile.name} profile is up to date, skipping`);
        continue;
      }

      await generateSingleProfile(profile, resolvedProvider, resolvedModel, username);
    }
  } catch (error: unknown) {
    log.error('Staleness check failed:', error);
  }
};
