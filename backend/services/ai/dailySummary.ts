// services/ai/dailySummary.ts
// Session-level daily summaries are written to per-user Markdown files and refreshed on stop/switch/startup catch-up.

import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { getUserPaths } from '../../config.js';
import { getSession, getSessionsNeedingSummary, updateSession } from '../storage/database.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { createLogger } from '../../utils/logger.js';
import { event } from '../analytics/index.js';

const log = createLogger('DAILY_SUMMARY');

// ── Limits ──

const DEFAULT_MAX_TOKENS = 1024;
const MAX_ERROR_LOG_CHARS = 500;
const MAX_RESPONSE_LOG_CHARS = 300;
const MAX_TRANSCRIPT_CHARS = 8000;
const FALLBACK_SUMMARY_PREVIEW_CHARS = 80;
const SESSION_ID_PREVIEW_LENGTH = 8;

// ── Provider Configuration ──

export const PROVIDER_ENDPOINTS: Record<string, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  grok: 'https://api.x.ai/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
};

export const SUMMARY_MODELS: Record<string, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5-20251001',
  grok: 'grok-3-mini-fast',
  groq: 'gemma2-9b-it',
  openrouter: 'openai/gpt-oss-20b',
};

const SUMMARY_PROVIDER_PRIORITY = ['google', 'openai', 'anthropic', 'grok', 'groq', 'openrouter'] as const;

// ── LLM Helpers ──

const getAxiosErrorPreview = (error: unknown): { status: number | string; responseBody: string } => {
  if (!axios.isAxiosError(error)) {
    return {
      status: 'unknown',
      responseBody: String(error),
    };
  }

  const status = error.response?.status ?? 'unknown';
  const responseData = typeof error.response?.data === 'string'
    ? error.response.data
    : JSON.stringify(error.response?.data ?? '');

  return {
    status,
    responseBody: responseData.slice(0, MAX_ERROR_LOG_CHARS),
  };
};

const callOpenAICompatibleProvider = async (
  endpoint: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string,
  maxTokens: number = DEFAULT_MAX_TOKENS,
): Promise<string | null> => {
  try {
    log.debug(`Calling: ${endpoint} model=${model} max_tokens=${maxTokens}`);
    const { data: responseData } = await axios.post(endpoint, {
      model,
      max_tokens: maxTokens,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    }, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    const generatedContent = responseData?.choices?.[0]?.message?.content?.trim() || null;
    if (!generatedContent) {
      log.warn(`Empty content. choices[0]: ${JSON.stringify(responseData?.choices?.[0]).slice(0, MAX_ERROR_LOG_CHARS)}`);
    }
    return generatedContent;
  } catch (error: unknown) {
    const { status, responseBody } = getAxiosErrorPreview(error);
    log.error(`LLM call failed (${status}): ${responseBody}`);
    return null;
  }
};

const callAnthropic = async (
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string,
  maxTokens: number = DEFAULT_MAX_TOKENS,
): Promise<string | null> => {
  try {
    log.debug(`Calling Anthropic model=${model} max_tokens=${maxTokens}`);
    const { data: responseData } = await axios.post(PROVIDER_ENDPOINTS.anthropic, {
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userContent }],
    }, {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
    });

    const textBlock = responseData?.content?.find((block: any) => block.type === 'text');
    return textBlock?.text?.trim() || null;
  } catch (error: unknown) {
    const { status, responseBody } = getAxiosErrorPreview(error);
    log.error(`Anthropic call failed (${status}): ${responseBody}`);
    return null;
  }
};

const getSummaryModel = (provider: string, sessionModel: string): string => {
  return SUMMARY_MODELS[provider] || sessionModel;
};

export const callLLM = async (
  provider: string,
  sessionModel: string,
  systemPrompt: string,
  userContent: string,
  maxTokens: number = DEFAULT_MAX_TOKENS,
  username?: string | null,
  // When true, `sessionModel` is used as-is instead of being overridden to the
  // summary model. Title generation needs this because TITLE_MODELS picks cheap
  // non-thinking models that fit inside a tight token budget.
  useExactModel: boolean = false,
): Promise<string | null> => {
  const apiKey = getProviderKey(provider, username || undefined);
  if (!apiKey) {
    log.warn(`No API key for provider "${provider}"`);
    return null;
  }

  const model = useExactModel ? sessionModel : getSummaryModel(provider, sessionModel);
  if (model !== sessionModel) {
    log.debug(`Using summary model "${model}" instead of session model "${sessionModel}"`);
  }

  // Analytics: track every backend-initiated model API call. Captures provider, model,
  // duration, success/failure. No prompt/response content (PII risk + size).
  const startedAt = Date.now();
  let result: string | null = null;
  try {
    if (provider === 'anthropic') {
      result = await callAnthropic(apiKey, model, systemPrompt, userContent, maxTokens);
    } else {
      const endpoint = PROVIDER_ENDPOINTS[provider];
      if (!endpoint) {
        log.warn(`Unknown provider "${provider}"`);
        return null;
      }
      result = await callOpenAICompatibleProvider(endpoint, apiKey, model, systemPrompt, userContent, maxTokens);
    }

    const duration_ms = Date.now() - startedAt;
    if (result === null) {
      // The provider call returned null — already logged inside the helper. Record as failure.
      event.record('model.api_failed', {
        provider,
        model,
        duration_ms,
        reason: 'null_response',
      }, { level: 'warn' });
    } else {
      event.record('model.api_called', {
        provider,
        model,
        duration_ms,
        response_chars: result.length,
      });
    }
    return result;
  } catch (error: unknown) {
    event.record('model.api_failed', {
      provider,
      model,
      duration_ms: Date.now() - startedAt,
      error: (error as Error)?.message || String(error),
    }, { level: 'error' });
    throw error;
  }
};

// ── Session Summary Prompt ──

const SESSION_SUMMARY_PROMPT = `You are a session summarizer. Analyze the full user↔assistant transcript below and return a JSON object with exactly these keys:

{
  "chatSummary": ["<one-line summary of each distinct task/topic discussed>"],
  "workstylePatterns": ["<how user interacts: tone, brevity, tool preferences, phrasing style>"],
  "personalPatterns": ["<stable personal attributes: hobbies, domain interests, routine preferences>"],
  "keyInteractions": ["<notable interactions: breakthroughs, errors resolved, decisions made>"],
  "tags": ["<lowercase topic slug, e.g. 'postgres', 'auth-refactor', 'rate-limiting'>"]
}

Rules:
- Each array item must be under 150 characters
- chatSummary: 1-5 items covering the main topics
- workstylePatterns: 0-3 items — focus on HOW the user communicates and works with the assistant
- personalPatterns: 0-2 items — stable personal attributes only (hobbies, domain interests, routine). Exclude life events, family details, travel plans
- keyInteractions: 0-3 items (only notable ones)
- tags: 2-8 items — normalized topic slugs used to retrieve this session later. Lowercase, hyphens only, no spaces, no punctuation, max 32 chars each. Prefer concrete technical terms (frameworks, services, subsystems, file names without extensions) over vague labels — 'bug', 'question', 'help', 'chat' are forbidden. Example good tags: "postgres", "auth-refactor", "docker-compose", "react-hooks", "stripe-webhooks".
- Return ONLY valid JSON, no markdown fences, no preamble`;

// ── Markdown File I/O ──

let markdownWriteQueue: Promise<unknown> = Promise.resolve();

const withMarkdownWriteLock = <T>(operation: () => Promise<T>): Promise<T> => {
  const nextOperation = markdownWriteQueue.then(operation, operation);
  markdownWriteQueue = nextOperation.then(() => {}, () => {});
  return nextOperation;
};

export const resolveSummariesDir = (username?: string | null): string => {
  if (!username) throw new Error('username is required for per-user storage');
  return getUserPaths(username).dailySummariesDir;
};

const getDayFilePath = (date: string, username?: string | null): string => {
  return path.join(resolveSummariesDir(username), `${date}.md`);
};

const ensureDailySummariesDir = (username?: string | null): void => {
  const dailySummariesDir = resolveSummariesDir(username);
  if (!fs.existsSync(dailySummariesDir)) {
    fs.mkdirSync(dailySummariesDir, { recursive: true });
  }
};

interface ParsedSections {
  header: string;
  sessions: string;
  chats: string;
  workstylePatterns: string;
  personalPatterns: string;
  interactions: string;
}

const SECTION_MARKERS = {
  sessions: '## Sessions',
  chats: '## Chats',
  workstylePatterns: '## Workstyle Patterns',
  personalPatterns: '## Personal Patterns',
  interactions: '## Key Interactions',
};

// Legacy marker for backward compatibility with old daily summary files
const LEGACY_PATTERNS_MARKER = '## User Patterns';

const createEmptyParsedSections = (): ParsedSections => ({
  header: '',
  sessions: '',
  chats: '',
  workstylePatterns: '',
  personalPatterns: '',
  interactions: '',
});

export const parseMdFile = (content: string): ParsedSections => {
  const sections = createEmptyParsedSections();

  const lines = content.split('\n');
  let currentSection: keyof ParsedSections = 'header';

  for (const line of lines) {
    if (line.startsWith(SECTION_MARKERS.sessions)) {
      currentSection = 'sessions';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.chats)) {
      currentSection = 'chats';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.workstylePatterns)) {
      currentSection = 'workstylePatterns';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.personalPatterns)) {
      currentSection = 'personalPatterns';
      continue;
    } else if (line.startsWith(LEGACY_PATTERNS_MARKER)) {
      // Backward compat: old "## User Patterns" → workstylePatterns
      currentSection = 'workstylePatterns';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.interactions)) {
      currentSection = 'interactions';
      continue;
    }

    sections[currentSection] += line + '\n';
  }

  for (const key of Object.keys(sections) as (keyof ParsedSections)[]) {
    sections[key] = sections[key].trimEnd();
  }

  return sections;
};

const buildMdFile = (date: string, sections: ParsedSections): string => {
  const header = sections.header || `# Daily Summary — ${date}`;
  const parts = [
    header,
    '',
    SECTION_MARKERS.sessions,
    sections.sessions,
    '',
    SECTION_MARKERS.chats,
    sections.chats,
    '',
    SECTION_MARKERS.workstylePatterns,
    sections.workstylePatterns,
    '',
    SECTION_MARKERS.personalPatterns,
    sections.personalPatterns,
    '',
    SECTION_MARKERS.interactions,
    sections.interactions,
    '', // trailing newline
  ];
  return parts.join('\n');
};

const appendBulletItems = (existingSection: string, items: string[]): string => {
  if (items.length === 0) return existingSection;
  const bulletLines = items.map((item) => `- ${item}`).join('\n');
  return `${existingSection}\n${bulletLines}`;
};

const formatSessionEntry = (sessionTitle: string | null, sessionId: string): string => {
  const resolvedSessionTitle = sessionTitle || 'Untitled Session';
  const shortSessionId = sessionId.slice(0, SESSION_ID_PREVIEW_LENGTH);
  return `\n- **${resolvedSessionTitle}** (\`${shortSessionId}…\`)`;
};

const formatSummaryDate = (createdAt: string): string => {
  const createdDate = new Date(createdAt);
  const year = createdDate.getFullYear();
  const month = String(createdDate.getMonth() + 1).padStart(2, '0');
  const day = String(createdDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const clearNeedsSummaryFlag = async (sessionId: string): Promise<void> => {
  await updateSession(sessionId, { needsSummary: false }).catch((error: unknown) => {
    log.error(`Failed to clear needsSummary for ${sessionId}:`, error);
  });
};

const buildFallbackSummaryData = (userMessageCount: number, firstUserMessage: string | undefined): SummaryData => {
  const firstMessage = firstUserMessage || 'Unknown topic';
  const preview = firstMessage.length > FALLBACK_SUMMARY_PREVIEW_CHARS
    ? `${firstMessage.slice(0, FALLBACK_SUMMARY_PREVIEW_CHARS).trim()}...`
    : firstMessage;

  return {
    chatSummary: [`Session with ${userMessageCount} message(s): ${preview}`],
    workstylePatterns: [],
    personalPatterns: [],
    keyInteractions: [],
    tags: [],
  };
};

export const selectCatchUpProvider = (username: string | null): { provider: string; model: string } => {
  for (const provider of SUMMARY_PROVIDER_PRIORITY) {
    if (getProviderKey(provider, username || undefined)) {
      return {
        provider,
        model: SUMMARY_MODELS[provider] || SUMMARY_MODELS.google,
      };
    }
  }

  return {
    provider: 'google',
    model: SUMMARY_MODELS.google,
  };
};

const triggerProfileGeneration = (provider: string, model: string, username: string | null): void => {
  import('./personalization.js').then((personalizationModule) => {
    personalizationModule.checkAndGeneratePersonalization(provider, model, username).catch((error: unknown) => {
      log.error('Personalization generation failed:', error);
    });
  });
};

// ── In-Flight Deduplication ──

const inFlightSummaries = new Set<string>();

// ── Transcript Building ──

interface TranscriptMessage {
  role: string;
  content?: string;
  finalText?: string;
}

const getTranscriptMessageText = (message: TranscriptMessage): string => {
  if (message.role === 'user') {
    return (message.content || '').trim();
  }

  return (message.finalText || message.content || '').trim();
};

export const buildTranscript = (messages: TranscriptMessage[]): string => {
  const lines: string[] = [];
  let transcriptLength = 0;

  for (const message of messages) {
    const messageText = getTranscriptMessageText(message);
    if (!messageText) continue;

    const speakerLabel = message.role === 'user' ? 'USER' : 'ASSISTANT';
    const transcriptEntry = `[${speakerLabel}]: ${messageText}`;

    if (transcriptLength + transcriptEntry.length > MAX_TRANSCRIPT_CHARS) {
      lines.push('[...truncated]');
      break;
    }

    lines.push(transcriptEntry);
    transcriptLength += transcriptEntry.length;
  }

  return lines.join('\n\n');
};

// ── LLM Response Parsing ──

export interface SummaryData {
  chatSummary: string[];
  workstylePatterns: string[];
  personalPatterns: string[];
  keyInteractions: string[];
  // Retrieval slugs stored in session_tags — never rendered in the daily markdown.
  tags: string[];
}

const stripMarkdownFence = (rawResponse: string): string => {
  const trimmedResponse = rawResponse.trim();
  if (!trimmedResponse.startsWith('```')) {
    return trimmedResponse;
  }

  return trimmedResponse
    .replace(/^```(?:json)?\n?/, '')
    .replace(/\n?```$/, '')
    .trim();
};

const parseBulletListFallback = (rawResponse: string): SummaryData => {
  const bulletItems = rawResponse
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim())
    .filter(Boolean);

  return {
    chatSummary: bulletItems.length > 0 ? bulletItems : ['Session summary unavailable'],
    workstylePatterns: [],
    personalPatterns: [],
    keyInteractions: [],
    tags: [],
  };
};

const parseLLMResponse = (raw: string): SummaryData => {
  try {
    const parsedResponse = JSON.parse(stripMarkdownFence(raw));

    const workstylePatterns = Array.isArray(parsedResponse.workstylePatterns)
      ? parsedResponse.workstylePatterns
      : Array.isArray(parsedResponse.userPatterns)
        ? parsedResponse.userPatterns
        : [];

    return {
      chatSummary: Array.isArray(parsedResponse.chatSummary) ? parsedResponse.chatSummary : [],
      workstylePatterns,
      personalPatterns: Array.isArray(parsedResponse.personalPatterns) ? parsedResponse.personalPatterns : [],
      keyInteractions: Array.isArray(parsedResponse.keyInteractions) ? parsedResponse.keyInteractions : [],
      tags: Array.isArray(parsedResponse.tags) ? parsedResponse.tags : [],
    };
  } catch {
    return parseBulletListFallback(raw);
  }
};

// ── Daily Summary Merging ──

const readDailySummarySections = (filePath: string): ParsedSections => {
  if (!fs.existsSync(filePath)) {
    return createEmptyParsedSections();
  }

  return parseMdFile(fs.readFileSync(filePath, 'utf-8'));
};

const mergeSummaryIntoDay = async (
  date: string,
  sessionId: string,
  sessionTitle: string | null,
  summaryData: SummaryData,
  username?: string | null,
): Promise<void> => withMarkdownWriteLock(async () => {
  ensureDailySummariesDir(username);

  const filePath = getDayFilePath(date, username);
  const sections = readDailySummarySections(filePath);

  sections.sessions += formatSessionEntry(sessionTitle, sessionId);
  sections.chats = appendBulletItems(sections.chats, summaryData.chatSummary);
  sections.workstylePatterns = appendBulletItems(sections.workstylePatterns, summaryData.workstylePatterns);
  sections.personalPatterns = appendBulletItems(sections.personalPatterns, summaryData.personalPatterns);
  sections.interactions = appendBulletItems(sections.interactions, summaryData.keyInteractions);

  fs.writeFileSync(filePath, buildMdFile(date, sections), 'utf-8');
  log.debug(`Merged summary into ${filePath}`);
});

// ── Session Summary Generation ──

export const generateSessionSummary = async (
  sessionId: string,
  provider: string,
  model: string,
  username: string | null,
): Promise<void> => {
  if (!username) {
    log.debug(`No userId for session ${sessionId}, skipping summary`);
    return;
  }

  if (inFlightSummaries.has(sessionId)) {
    log.debug(`Already generating for session ${sessionId}, skipping`);
    return;
  }
  inFlightSummaries.add(sessionId);

  try {
    const session = await getSession(sessionId);
    if (!session) {
      log.debug(`No DB record for session ${sessionId}, skipping`);
      return;
    }

    const userMessages = session.messages.filter((message) => message.role === 'user');
    if (userMessages.length === 0) {
      log.debug(`0 user messages in session ${sessionId}, clearing flag`);
      await clearNeedsSummaryFlag(sessionId);
      return;
    }

    const transcript = buildTranscript(session.messages);
    if (!transcript) {
      log.debug(`Empty transcript for session ${sessionId}, clearing flag`);
      await clearNeedsSummaryFlag(sessionId);
      return;
    }

    log.debug(`Generating summary for session ${sessionId} (${userMessages.length} user msgs, ${transcript.length} chars)`);

    const startedAt = Date.now();
    const rawSummary = await callLLM(provider, model, SESSION_SUMMARY_PROMPT, transcript, DEFAULT_MAX_TOKENS, username);
    const summaryData = rawSummary
      ? parseLLMResponse(rawSummary)
      : buildFallbackSummaryData(userMessages.length, userMessages[0]?.content);

    if (rawSummary) {
      log.debug(`LLM response: ${rawSummary.slice(0, MAX_RESPONSE_LOG_CHARS)}`);
    } else {
      log.warn('Using fallback summary (LLM returned null)');
    }

    const summaryDate = formatSummaryDate(session.createdAt);
    await mergeSummaryIntoDay(summaryDate, sessionId, session.title, summaryData, username);
    // Gist is a durable per-session retrieval artifact; failure here must not
    // block the daily-summary or personalization pipeline.
    const { writeSessionGist } = await import('./sessionGist.js');
    await writeSessionGist({ session, summaryData, transcript, provider, model, username }).catch((error: unknown) => {
      log.error(`Gist write failed for ${sessionId}:`, error);
    });
    triggerProfileGeneration(provider, model, username);
    await clearNeedsSummaryFlag(sessionId);

    log.debug(`Summary complete for session ${sessionId} (date: ${summaryDate})`);
    event.record('background.completed', {
      job: 'session_summary',
      duration_ms: Date.now() - startedAt,
      used_fallback: !rawSummary,
    }, { session_id: sessionId });
  } catch (error: unknown) {
    log.error(`Error generating summary for ${sessionId}:`, error);
    event.record('background.failed', {
      job: 'session_summary',
      error: (error as Error)?.message || String(error),
    }, { level: 'error', session_id: sessionId });
  } finally {
    inFlightSummaries.delete(sessionId);
  }
};

// ── Startup Catch-Up ──

export const catchUpPendingSummaries = async (): Promise<void> => {
  try {
    const pendingSessions = await getSessionsNeedingSummary();

    if (pendingSessions.length === 0) {
      log.info('No pending summaries on startup');
      return;
    }

    const actionableSessions = pendingSessions.filter((session) => !!session.userId);
    if (actionableSessions.length === 0) {
      log.info(`Catch-up: ${pendingSessions.length} session(s) flagged but none have userId, skipping`);
      return;
    }

    log.info(`Catch-up: processing ${actionableSessions.length} of ${pendingSessions.length} session(s) sequentially`);

    for (const session of actionableSessions) {
      const { provider, model } = selectCatchUpProvider(session.userId);
      await generateSessionSummary(session.id, provider, model, session.userId).catch((error: unknown) => {
        log.error(`Catch-up failed for ${session.id}:`, error);
      });
    }

    log.info(`Catch-up complete: ${actionableSessions.length} session(s) processed`);
  } catch (error: unknown) {
    log.error('Catch-up scan failed:', error);
  }
};

// ── Shutdown Cleanup ──

export const markAllSessionsDirty = async (sessionIds: string[]): Promise<void> => {
  for (const sessionId of sessionIds) {
    try {
      const session = await getSession(sessionId);
      if (!session) continue;

      const hasUserMessages = session.messages.some((message) => message.role === 'user');
      if (!hasUserMessages) continue;

      await updateSession(sessionId, { needsSummary: true });
      log.debug(`Marked session ${sessionId} as needsSummary on shutdown`);
    } catch (error: unknown) {
      log.error(`Failed to mark session ${sessionId} dirty:`, error);
    }
  }
};
