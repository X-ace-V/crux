// services/dailySummary.ts
// Session-level daily summary generation — produces structured Markdown files.
// Summaries are triggered on session stop / session switch, with startup catch-up
// for sessions that were never summarized (e.g., after a crash).

import fs from 'fs';
import path from 'path';
import { DAILY_SUMMARIES_DIR } from '../config.js';
import { getSession, getSessionsNeedingSummary, updateSession } from './database.js';
import { getProviderKey } from './apiKeys.js';

// ============================================
// Provider API endpoints & models (kept from v1)
// ============================================

export const PROVIDER_ENDPOINTS: Record<string, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  deepseek: 'https://api.deepseek.com/v1/chat/completions',
  moonshot: 'https://api.moonshot.cn/v1/chat/completions',
  grok: 'https://api.x.ai/v1/chat/completions',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
  minimax: 'https://api.minimax.chat/v1/text/chatcompletion_v2',
  zai: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
};

export const SUMMARY_MODELS: Record<string, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5-20251001',
  deepseek: 'deepseek-chat',
  grok: 'grok-3-mini-fast',
  qwen: 'qwen-turbo',
};

// ============================================
// LLM helpers (kept from v1)
// ============================================

const callOpenAICompatible = async (
  endpoint: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  content: string,
): Promise<string | null> => {
  try {
    console.log(`[DAILY_SUMMARY] Calling: ${endpoint} model=${model}`);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`[DAILY_SUMMARY] LLM call failed (${res.status}): ${errBody.slice(0, 500)}`);
      return null;
    }

    const data = await res.json() as any;
    const result = data?.choices?.[0]?.message?.content?.trim() || null;
    if (!result) {
      console.warn(`[DAILY_SUMMARY] Empty content. choices[0]: ${JSON.stringify(data?.choices?.[0]).slice(0, 500)}`);
    }
    return result;
  } catch (err) {
    console.error(`[DAILY_SUMMARY] Fetch error for ${endpoint}:`, err);
    return null;
  }
};

const callAnthropic = async (
  apiKey: string,
  model: string,
  systemPrompt: string,
  content: string,
): Promise<string | null> => {
  try {
    console.log(`[DAILY_SUMMARY] Calling Anthropic model=${model}`);
    const res = await fetch(PROVIDER_ENDPOINTS.anthropic, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: 'user', content }],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`[DAILY_SUMMARY] Anthropic call failed (${res.status}): ${errBody.slice(0, 500)}`);
      return null;
    }

    const data = await res.json() as any;
    const block = data?.content?.find((b: any) => b.type === 'text');
    return block?.text?.trim() || null;
  } catch (err) {
    console.error(`[DAILY_SUMMARY] Fetch error for Anthropic:`, err);
    return null;
  }
};

export const callLLM = async (
  provider: string,
  sessionModel: string,
  systemPrompt: string,
  content: string,
): Promise<string | null> => {
  const apiKey = getProviderKey(provider);
  if (!apiKey) {
    console.warn(`[DAILY_SUMMARY] No API key for provider "${provider}"`);
    return null;
  }

  const model = SUMMARY_MODELS[provider] || sessionModel;
  if (model !== sessionModel) {
    console.log(`[DAILY_SUMMARY] Using summary model "${model}" instead of session model "${sessionModel}"`);
  }

  if (provider === 'anthropic') {
    return callAnthropic(apiKey, model, systemPrompt, content);
  }

  const endpoint = PROVIDER_ENDPOINTS[provider];
  if (!endpoint) {
    console.warn(`[DAILY_SUMMARY] Unknown provider "${provider}"`);
    return null;
  }
  return callOpenAICompatible(endpoint, apiKey, model, systemPrompt, content);
};

// ============================================
// Session summary prompt
// ============================================

const SESSION_SUMMARY_PROMPT = `You are a session summarizer. Analyze the full user↔assistant transcript below and return a JSON object with exactly these keys:

{
  "chatSummary": ["<one-line summary of each distinct task/topic discussed>"],
  "userPatterns": ["<observed user behavior patterns: communication style, preferences, domain interests>"],
  "keyInteractions": ["<notable interactions: breakthroughs, errors resolved, decisions made>"]
}

Rules:
- Each array item must be under 150 characters
- chatSummary: 1-5 items covering the main topics
- userPatterns: 0-3 items (only if you observe real patterns, otherwise empty array)
- keyInteractions: 0-3 items (only notable ones)
- Return ONLY valid JSON, no markdown fences, no preamble`;

// ============================================
// Markdown file I/O with mutex
// ============================================

let mdQueue: Promise<any> = Promise.resolve();

const withMdLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = mdQueue.then(fn, fn);
  mdQueue = next.then(() => {}, () => {});
  return next;
};

const getDayFilePath = (date: string): string => {
  return path.join(DAILY_SUMMARIES_DIR, `${date}.md`);
};

const ensureDailySummariesDir = (): void => {
  if (!fs.existsSync(DAILY_SUMMARIES_DIR)) {
    fs.mkdirSync(DAILY_SUMMARIES_DIR, { recursive: true });
  }
};

interface ParsedSections {
  header: string;
  sessions: string;
  chats: string;
  patterns: string;
  interactions: string;
}

const SECTION_MARKERS = {
  sessions: '## Sessions',
  chats: '## Chats',
  patterns: '## User Patterns',
  interactions: '## Key Interactions',
};

export const parseMdFile = (content: string): ParsedSections => {
  const sections: ParsedSections = {
    header: '',
    sessions: '',
    chats: '',
    patterns: '',
    interactions: '',
  };

  const lines = content.split('\n');
  let currentSection: keyof ParsedSections = 'header';

  for (const line of lines) {
    if (line.startsWith(SECTION_MARKERS.sessions)) {
      currentSection = 'sessions';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.chats)) {
      currentSection = 'chats';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.patterns)) {
      currentSection = 'patterns';
      continue;
    } else if (line.startsWith(SECTION_MARKERS.interactions)) {
      currentSection = 'interactions';
      continue;
    }

    sections[currentSection] += line + '\n';
  }

  // Trim trailing newlines from each section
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
    SECTION_MARKERS.patterns,
    sections.patterns,
    '',
    SECTION_MARKERS.interactions,
    sections.interactions,
    '', // trailing newline
  ];
  return parts.join('\n');
};

// ============================================
// In-flight dedup
// ============================================

const inFlightSummaries = new Set<string>();

// ============================================
// Build transcript from DB messages
// ============================================

const MAX_TRANSCRIPT_CHARS = 8000;

const buildTranscript = (messages: { role: string; content?: string; finalText?: string }[]): string => {
  const lines: string[] = [];
  let totalLen = 0;

  for (const msg of messages) {
    const text = msg.role === 'user'
      ? (msg.content || '').trim()
      : (msg.finalText || msg.content || '').trim();

    if (!text) continue;

    const prefix = msg.role === 'user' ? 'USER' : 'ASSISTANT';
    const entry = `[${prefix}]: ${text}`;

    if (totalLen + entry.length > MAX_TRANSCRIPT_CHARS) {
      lines.push('[...truncated]');
      break;
    }

    lines.push(entry);
    totalLen += entry.length;
  }

  return lines.join('\n\n');
};

// ============================================
// Parse LLM response
// ============================================

interface SummaryData {
  chatSummary: string[];
  userPatterns: string[];
  keyInteractions: string[];
}

const parseLLMResponse = (raw: string): SummaryData => {
  // Try JSON parse first
  try {
    // Strip markdown fences if present
    let cleaned = raw.trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    }
    const parsed = JSON.parse(cleaned);
    return {
      chatSummary: Array.isArray(parsed.chatSummary) ? parsed.chatSummary : [],
      userPatterns: Array.isArray(parsed.userPatterns) ? parsed.userPatterns : [],
      keyInteractions: Array.isArray(parsed.keyInteractions) ? parsed.keyInteractions : [],
    };
  } catch {
    // Fallback: treat as bullet lines
    const bullets = raw
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.startsWith('- '))
      .map(l => l.slice(2).trim())
      .filter(Boolean);

    return {
      chatSummary: bullets.length > 0 ? bullets : ['Session summary unavailable'],
      userPatterns: [],
      keyInteractions: [],
    };
  }
};

// ============================================
// Merge summary data into day file
// ============================================

const mergeSummaryIntoDay = async (
  date: string,
  sessionId: string,
  sessionTitle: string | null,
  data: SummaryData,
): Promise<void> => withMdLock(async () => {
  ensureDailySummariesDir();

  const filePath = getDayFilePath(date);
  let sections: ParsedSections;

  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, 'utf-8');
    sections = parseMdFile(existing);
  } else {
    sections = { header: '', sessions: '', chats: '', patterns: '', interactions: '' };
  }

  // Append session entry
  const title = sessionTitle || 'Untitled Session';
  const sessionEntry = `\n- **${title}** (\`${sessionId.slice(0, 8)}…\`)`;
  sections.sessions += sessionEntry;

  // Append chat summaries
  if (data.chatSummary.length > 0) {
    sections.chats += '\n' + data.chatSummary.map(s => `- ${s}`).join('\n');
  }

  // Append user patterns
  if (data.userPatterns.length > 0) {
    sections.patterns += '\n' + data.userPatterns.map(p => `- ${p}`).join('\n');
  }

  // Append key interactions
  if (data.keyInteractions.length > 0) {
    sections.interactions += '\n' + data.keyInteractions.map(i => `- ${i}`).join('\n');
  }

  const md = buildMdFile(date, sections);
  fs.writeFileSync(filePath, md, 'utf-8');
  console.log(`[DAILY_SUMMARY] Merged summary into ${filePath}`);
});

// ============================================
// Main: generateSessionSummary
// ============================================

export const generateSessionSummary = async (
  sessionId: string,
  provider: string,
  model: string,
  userId: string | null,
): Promise<void> => {
  // Dedup — skip if already generating for this session
  if (inFlightSummaries.has(sessionId)) {
    console.log(`[DAILY_SUMMARY] Already generating for session ${sessionId}, skipping`);
    return;
  }
  inFlightSummaries.add(sessionId);

  try {
    const session = await getSession(sessionId);
    if (!session) {
      console.log(`[DAILY_SUMMARY] No DB record for session ${sessionId}, skipping`);
      return;
    }

    // Count user messages
    const userMessages = session.messages.filter(m => m.role === 'user');
    if (userMessages.length === 0) {
      console.log(`[DAILY_SUMMARY] 0 user messages in session ${sessionId}, clearing flag`);
      await updateSession(sessionId, { needsSummary: false }).catch(() => {});
      return;
    }

    // Build transcript
    const transcript = buildTranscript(session.messages);
    if (!transcript) {
      console.log(`[DAILY_SUMMARY] Empty transcript for session ${sessionId}, clearing flag`);
      await updateSession(sessionId, { needsSummary: false }).catch(() => {});
      return;
    }

    console.log(`[DAILY_SUMMARY] Generating summary for session ${sessionId} (${userMessages.length} user msgs, ${transcript.length} chars)`);

    // Call LLM
    const raw = await callLLM(provider, model, SESSION_SUMMARY_PROMPT, transcript);

    let data: SummaryData;
    if (raw) {
      console.log(`[DAILY_SUMMARY] LLM response: ${raw.slice(0, 300)}`);
      data = parseLLMResponse(raw);
    } else {
      // Fallback summary
      const firstMsg = userMessages[0]?.content || 'Unknown topic';
      const short = firstMsg.length > 80 ? firstMsg.slice(0, 80).trim() + '...' : firstMsg;
      data = {
        chatSummary: [`Session with ${userMessages.length} message(s): ${short}`],
        userPatterns: [],
        keyInteractions: [],
      };
      console.log(`[DAILY_SUMMARY] Using fallback summary (LLM returned null)`);
    }

    // Use session's creation date for the file name
    const date = session.createdAt.slice(0, 10);

    // Merge into day file
    await mergeSummaryIntoDay(date, sessionId, session.title, data);

    // Day-change detection: if this summary is for a past date, that day is complete
    const today = new Date().toISOString().slice(0, 10);
    if (date !== today) {
      import('./personalization.js').then(mod => {
        mod.checkAndGeneratePersonalization(provider, model).catch((err: unknown) => {
          console.error('[DAILY_SUMMARY] Personalization generation failed:', err);
        });
      });
    }

    // Clear flag
    await updateSession(sessionId, { needsSummary: false }).catch(err => {
      console.error(`[DAILY_SUMMARY] Failed to clear needsSummary for ${sessionId}:`, err);
    });

    console.log(`[DAILY_SUMMARY] Summary complete for session ${sessionId} (date: ${date})`);
  } catch (err) {
    // needsSummary stays true — will be retried on next startup
    console.error(`[DAILY_SUMMARY] Error generating summary for ${sessionId}:`, err);
  } finally {
    inFlightSummaries.delete(sessionId);
  }
};

// ============================================
// Startup catch-up
// ============================================

export const catchUpPendingSummaries = async (): Promise<void> => {
  try {
    const pending = await getSessionsNeedingSummary();

    if (pending.length === 0) {
      console.log('[DAILY_SUMMARY] No pending summaries on startup');
      return;
    }

    console.log(`[DAILY_SUMMARY] Catch-up: ${pending.length} session(s) need summaries`);

    for (const session of pending) {
      // Use a default provider/model — the session's original provider may not matter
      // since we use cheap summary models anyway. Try google first, then any available.
      const providers = ['google', 'openai', 'anthropic', 'deepseek', 'grok', 'qwen'];
      let provider = 'google';
      let model = 'gemini-2.5-flash';

      for (const p of providers) {
        if (getProviderKey(p)) {
          provider = p;
          model = SUMMARY_MODELS[p] || model;
          break;
        }
      }

      generateSessionSummary(session.id, provider, model, null).catch(err => {
        console.error(`[DAILY_SUMMARY] Catch-up failed for ${session.id}:`, err);
      });
    }
  } catch (err) {
    console.error('[DAILY_SUMMARY] Catch-up scan failed:', err);
  }
};

// ============================================
// Graceful shutdown: mark active sessions dirty
// ============================================

export const markAllSessionsDirty = async (sessionIds: string[]): Promise<void> => {
  for (const id of sessionIds) {
    try {
      const session = await getSession(id);
      if (!session) continue;

      // Only mark if session has user messages
      const hasUserMessages = session.messages.some(m => m.role === 'user');
      if (!hasUserMessages) continue;

      await updateSession(id, { needsSummary: true });
      console.log(`[DAILY_SUMMARY] Marked session ${id} as needsSummary on shutdown`);
    } catch (err) {
      console.error(`[DAILY_SUMMARY] Failed to mark session ${id} dirty:`, err);
    }
  }
};
