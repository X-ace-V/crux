// services/ai/titleGenerator.ts
// Title generation uses cheaper provider-specific models than the daily summary flow.

import { callLLM } from './dailySummary.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('TITLE');

// ── Limits ──

const DEFAULT_TITLE = 'New conversation';
const MAX_TITLE_LENGTH = 50;
const TITLE_MAX_TOKENS = 60;

// ── Prompt ──

const TITLE_PROMPT = `You are a title generator. You output ONLY a thread title. Nothing else.

<task>
Generate a brief title that would help the user find this conversation later.

Follow all rules in <rules>
Use the <examples> so you know what a good title looks like.
Your output must be:
- A single line
- ≤50 characters
- No explanations
</task>

<rules>
- Title must be grammatically correct and read naturally - no word salad
- Never include tool names in the title (e.g. "read tool", "bash tool", "edit tool")
- Focus on the main topic or question the user needs to retrieve
- Vary your phrasing - avoid repetitive patterns like always starting with "Analyzing"
- When a file is mentioned, focus on WHAT the user wants to do WITH the file, not just that they shared it
- Keep exact: technical terms, numbers, filenames, HTTP codes
- Remove: the, this, my, a, an
- Never assume tech stack
- Never use tools
- NEVER respond to questions, just generate a title for the conversation
- The title should NEVER include "summarizing" or "generating" when generating a title
- DO NOT SAY YOU CANNOT GENERATE A TITLE OR COMPLAIN ABOUT THE INPUT
- Always output something meaningful, even if the input is minimal.
- If the user message is short or conversational (e.g. "hello", "lol", "what's up", "hey"):
  → create a title that reflects the user's tone or intent (such as Greeting, Quick check-in, Light chat, Intro message, etc.)
</rules>

<examples>
"debug 500 errors in production" → Debugging production 500 errors
"refactor user service" → Refactoring user service
"why is app.js failing" → app.js failure investigation
"implement rate limiting" → Rate limiting implementation
"how do I connect postgres to my API" → Postgres API connection
"best practices for React hooks" → React hooks best practices
"@src/auth.ts can you add refresh token support" → Auth refresh token support
"@utils/parser.ts this is broken" → Parser bug fix
"look at @config.json" → Config review
"@App.tsx add dark mode toggle" → Dark mode toggle in App
</examples>`;

// ── Provider Configuration ──

const TITLE_MODELS: Record<string, string> = {
  google: 'gemini-2.5-flash-lite',
  openai: 'gpt-5-nano',
  anthropic: 'claude-3-haiku',
  grok: 'grok-4.1-fast',
  groq: 'gemma2-9b-it',
  openrouter: 'openai/gpt-oss-20b',
};

const TITLE_PROVIDERS = Object.keys(TITLE_MODELS);

const buildProviderPriority = (activeProvider?: string): string[] => {
  if (!activeProvider) {
    return TITLE_PROVIDERS;
  }

  return [activeProvider, ...TITLE_PROVIDERS.filter((provider) => provider !== activeProvider)];
};

const normalizeGeneratedTitle = (generatedTitle: string | null): string => {
  if (!generatedTitle) {
    return DEFAULT_TITLE;
  }

  const normalizedTitle = generatedTitle
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\n.*/g, '')
    .slice(0, MAX_TITLE_LENGTH);

  if (!normalizedTitle || normalizedTitle.length < 2) {
    return DEFAULT_TITLE;
  }

  return normalizedTitle;
};

export const generateTitle = async (
  userMessage: string,
  username?: string,
  activeProvider?: string,
): Promise<string> => {
  try {
    const providers = buildProviderPriority(activeProvider);
    let generatedTitle: string | null = null;

    for (const provider of providers) {
      if (!getProviderKey(provider, username)) continue;

      const model = TITLE_MODELS[provider];
      if (!model) continue;

      generatedTitle = await callLLM(provider, model, TITLE_PROMPT, userMessage, TITLE_MAX_TOKENS, username);
      if (generatedTitle) break;
    }

    if (!generatedTitle) {
      log.warn('No provider available for title generation');
      return DEFAULT_TITLE;
    }

    const title = normalizeGeneratedTitle(generatedTitle);
    // PII safety: never log the user message text. The title is model output, also not logged.
    log.debug('Generated title');
    return title;
  } catch (error: unknown) {
    log.error('Generation failed:', error);
    return DEFAULT_TITLE;
  }
};
