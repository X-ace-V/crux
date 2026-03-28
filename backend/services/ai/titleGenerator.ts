// services/titleGenerator.ts
// Generates chat session titles using the user's active provider/model.
// Falls back through available providers if the active one fails.

import { callLLM, SUMMARY_MODELS } from './dailySummary.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('TITLE');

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

// Provider priority for title generation (cheapest/fastest first)
const TITLE_PROVIDERS = Object.keys(SUMMARY_MODELS);

export const generateTitle = async (
  userMessage: string,
  username?: string,
  activeProvider?: string,
  activeModel?: string,
): Promise<string> => {
  try {
    // Build ordered provider list: active provider first, then fallbacks
    const providers = activeProvider
      ? [activeProvider, ...TITLE_PROVIDERS.filter(p => p !== activeProvider)]
      : TITLE_PROVIDERS;

    let result: string | null = null;

    for (const provider of providers) {
      if (!getProviderKey(provider, username)) continue;

      const model = provider === activeProvider && activeModel
        ? activeModel
        : SUMMARY_MODELS[provider];

      if (!model) continue;

      result = await callLLM(provider, model, TITLE_PROMPT, userMessage, 60, username);
      if (result) break;
    }

    if (!result) {
      log.warn('No provider available for title generation');
      return 'New conversation';
    }

    // Clean up
    let title = result
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\n.*/g, '')
      .slice(0, 50);

    if (!title || title.length < 2) {
      title = 'New conversation';
    }

    log.info(`Generated: "${title}" from: "${userMessage.slice(0, 30)}..."`);
    return title;
  } catch (error) {
    log.error('Generation failed:', error);
    return 'New conversation';
  }
};
