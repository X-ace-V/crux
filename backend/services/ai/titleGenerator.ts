// services/ai/titleGenerator.ts
// Title generation uses cheaper provider-specific models than the daily summary flow.

import { callLLM } from './llmClient.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { getLocalEndpoint } from '../storage/localEndpoints.js';
import { getConnectedSubscriptionIds } from '../storage/subscriptions.js';
import { getAnySessionWithClient } from '../session/sessionManager.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('TITLE');

// ── Limits ──

const DEFAULT_TITLE = 'New conversation';
const MAX_TITLE_LENGTH = 60;
const MIN_TITLE_WORDS = 2;
const MAX_TITLE_WORDS = 4;
const TITLE_MAX_TOKENS = 80;

// ── Prompt ──

const TITLE_PROMPT = `You are a title generator. You output ONLY a thread title. Nothing else.

<task>
Generate a brief, descriptive title that would help the user find this conversation later.

Follow all rules in <rules>.
Use the <examples> so you know what a good title looks like.
Your output must be:
- A single line
- Between ${MIN_TITLE_WORDS} and ${MAX_TITLE_WORDS} words (inclusive) - never fewer, never more
- No explanations, no quotes, no trailing punctuation
</task>

<rules>
- Length: title MUST be ${MIN_TITLE_WORDS}–${MAX_TITLE_WORDS} words. One- or two-word titles are forbidden.
- Title must be grammatically correct and read naturally - no word salad, no gibberish.
- Be specific and concrete. Capture the actual subject, task, or question - not vague labels like "Greeting", "Hello", "Question", "Help", or "Chat".
- Focus on the main topic, intent, or task the user wants to retrieve later.
- Never include tool names (e.g. "read tool", "bash tool", "edit tool").
- When a file is mentioned, focus on WHAT the user wants to do WITH the file, not just that they shared it.
- Keep exact: technical terms, numbers, filenames, HTTP codes.
- Drop filler words: the, this, my, a, an.
- Vary phrasing - avoid always starting with "Analyzing" or "Debugging".
- Never assume a tech stack that wasn't mentioned.
- Never use tools. Never respond to the user's question - only output the title.
- Never include "summarizing" or "generating" in the title.
- Do NOT refuse or complain about the input. Always output a meaningful ${MIN_TITLE_WORDS}–${MAX_TITLE_WORDS}-word title.
- If the input is short or conversational (e.g. "hello", "hey", "lol", "what's up"), infer a plausible intent and produce a concrete ${MIN_TITLE_WORDS}–${MAX_TITLE_WORDS}-word title such as "Casual greeting and intro" or "Initial chat opening message". Never output a single word like "Greeting".
</rules>

<examples>
"debug 500 errors in production" → Debugging production 500 errors
"refactor user service" → Refactoring the user service
"why is app.js failing" → Investigating app.js failure cause
"implement rate limiting" → Implementing API rate limiting
"how do I connect postgres to my API" → Connecting Postgres to API
"best practices for React hooks" → React hooks best practices guide
"@src/auth.ts can you add refresh token support" → Adding auth refresh token support
"@utils/parser.ts this is broken" → Fixing parser.ts bug
"look at @config.json" → Reviewing config.json contents
"@App.tsx add dark mode toggle" → Dark mode toggle in App
"hello" → Casual greeting and introduction
"hey what's up" → Friendly check-in message
</examples>`;

// ── Provider Configuration ──

const TITLE_MODELS: Record<string, string> = {
  google: 'gemini-3.1-flash-lite',
  openai: 'gpt-5-nano',
  anthropic: 'claude-haiku-4-5-20251001',
  xai: 'grok-build-0.1',
  openrouter: 'google/gemini-3.1-flash-lite',
};

const TITLE_PROVIDERS = Object.keys(TITLE_MODELS);

const buildProviderPriority = (activeProvider?: string): string[] => {
  if (!activeProvider) {
    return TITLE_PROVIDERS;
  }

  return [activeProvider, ...TITLE_PROVIDERS.filter((provider) => provider !== activeProvider)];
};

// Words inside the [MIN, MAX] window are returned as-is; longer outputs are
// truncated to MAX_TITLE_WORDS, shorter ones fall back to DEFAULT_TITLE so we
// never persist a one-word "Greeting"-style title.
const enforceWordWindow = (cleanedTitle: string): string | null => {
  const words = cleanedTitle.split(/\s+/).filter(Boolean);
  if (words.length < MIN_TITLE_WORDS) return null;
  if (words.length > MAX_TITLE_WORDS) return words.slice(0, MAX_TITLE_WORDS).join(' ');
  return words.join(' ');
};

const normalizeGeneratedTitle = (generatedTitle: string | null): string => {
  if (!generatedTitle) {
    return DEFAULT_TITLE;
  }

  const cleanedTitle = generatedTitle
    .trim()
    .replace(/\n[\s\S]*$/, '')   // keep only the first line
    // Small local models often prepend a label ("Title:", "Here's a title -",
    // "**Thread title**:"). Only strips when a separator follows, so a genuine
    // title like "Title tag SEO" is left intact.
    .replace(/^\**\s*(?:(?:here'?s|here is)\s+(?:a\s+|the\s+)?)?(?:thread\s+|conversation\s+|chat\s+)?title\**\s*[:\-–—]+\**\s*/i, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[.!?,;:]+$/g, '')
    .trim()
    .slice(0, MAX_TITLE_LENGTH);

  const windowedTitle = enforceWordWindow(cleanedTitle);
  if (!windowedTitle) {
    return DEFAULT_TITLE;
  }

  return windowedTitle;
};

// ── Subscription fallback ──
// A subscription token can't be used by the direct llmClient call (it isn't an
// API key and targets a different backend), so when the user has ONLY a sub we
// generate the title through opencode — the one place that holds the token and
// knows how to call it. Cheap-model preference for the entitled catalog:
const CHEAP_MODEL_HINT = /mini|nano|flash|lite|fast|haiku|small/i;

const pickCheapModel = (models: string[]): string | null => {
  if (models.length === 0) return null;
  return models.find((m) => CHEAP_MODEL_HINT.test(m)) ?? models[0];
};

// Returns a raw (un-normalized) title via the user's connected subscription, or
// null if unavailable. Best-effort: any failure degrades to the default title.
const generateTitleViaSubscription = async (
  userMessage: string,
  username?: string,
): Promise<string | null> => {
  const subs = getConnectedSubscriptionIds(username);
  if (subs.length === 0) return null;

  const client = getAnySessionWithClient()?.client;
  if (!client) return null;

  try {
    // Find the cheapest entitled model among the connected sub providers.
    const provResp: any = await (client as any).config.providers();
    const provData = provResp?.data ?? provResp;
    const list = Array.isArray(provData?.providers) ? provData.providers
      : (Array.isArray(provData) ? provData : []);
    let chosen: { provider: string; model: string } | null = null;
    for (const providerId of subs) {
      const entry = list.find((p: any) => p?.id === providerId);
      const model = entry?.models ? pickCheapModel(Object.keys(entry.models)) : null;
      if (model) { chosen = { provider: providerId, model }; break; }
    }
    if (!chosen) return null;

    // Throwaway session so the title prompt never pollutes a real chat thread.
    const createResp: any = await client.session.create({ body: { title: 'title-gen' } });
    const tempId = (createResp?.data ?? createResp)?.id;
    if (!tempId) return null;

    try {
      const promptResp: any = await client.session.prompt({
        path: { id: tempId },
        body: {
          parts: [{ type: 'text', text: userMessage }],
          model: { providerID: chosen.provider, modelID: chosen.model },
          system: TITLE_PROMPT,        // title instructions as the system prompt
          tools: { '*': false },       // pure completion — never run tools
        },
      });
      const data = promptResp?.data ?? promptResp;
      const parts = data?.parts ?? data?.message?.parts ?? [];
      const text = Array.isArray(parts)
        ? parts.filter((p: any) => p?.type === 'text').map((p: any) => p.text || '').join('').trim()
        : '';
      return text || null;
    } finally {
      try { await (client as any).session.delete({ path: { id: tempId } }); } catch { /* best effort */ }
    }
  } catch (err) {
    log.warn(`Subscription title-gen failed: ${(err as Error)?.message || err}`);
    return null;
  }
};

export const generateTitle = async (
  userMessage: string,
  username?: string,
  activeProvider?: string,
  activeModel?: string,
): Promise<string> => {
  try {
    let generatedTitle: string | null = null;

    // A local endpoint has no API key and no TITLE_MODELS entry, so the cloud
    // loop below would skip it entirely. Route the title through the active
    // local model itself (there's no cheaper local title model to fall back to).
    if (activeProvider && activeModel && getLocalEndpoint(activeProvider, username)) {
      generatedTitle = await callLLM(activeProvider, activeModel, TITLE_PROMPT, userMessage, TITLE_MAX_TOKENS, username, true);
    } else {
      const providers = buildProviderPriority(activeProvider);
      for (const provider of providers) {
        if (!getProviderKey(provider, username)) continue;

        const model = TITLE_MODELS[provider];
        if (!model) continue;

        generatedTitle = await callLLM(provider, model, TITLE_PROMPT, userMessage, TITLE_MAX_TOKENS, username, true);
        if (generatedTitle) break;
      }
    }

    // No API-key provider produced a title — fall back to a connected
    // subscription (ChatGPT / Copilot / Grok) via opencode. Covers sub-only users.
    if (!generatedTitle) {
      generatedTitle = await generateTitleViaSubscription(userMessage, username);
    }

    if (!generatedTitle) {
      log.warn('No provider available for title generation');
      return DEFAULT_TITLE;
    }

    const title = normalizeGeneratedTitle(generatedTitle);
    if (title === DEFAULT_TITLE) {
      log.warn(`Title rejected → DEFAULT. Raw LLM output: "${generatedTitle}"`);
    } else {
      log.info(`Title: "${title}" (raw: "${generatedTitle}")`);
    }
    return title;
  } catch (error: unknown) {
    log.error('Generation failed:', error);
    return DEFAULT_TITLE;
  }
};
