// services/titleGenerator.ts
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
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
</examples>

User message:`;

let titleModel: ChatGoogleGenerativeAI | null = null;
let titleModelKey: string | null = null;

const getTitleModel = (username?: string): ChatGoogleGenerativeAI => {
  // Use stored Google key, fallback to env var
  const apiKey = getProviderKey('google', username) || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('No Google API key configured. Add one in Settings > Models.');
  }

  // Recreate model if key changed (e.g. user updated key in Settings)
  if (titleModel && titleModelKey === apiKey) return titleModel;

  titleModel = new ChatGoogleGenerativeAI({
    model: 'gemini-2.0-flash-lite', // Cheap & fast model for titles
    apiKey,
    temperature: 0.5,
    maxOutputTokens: 60,
  });
  titleModelKey = apiKey;

  return titleModel;
};

export const generateTitle = async (userMessage: string, username?: string): Promise<string> => {
  try {
    const model = getTitleModel(username);
    const response = await model.invoke(`${TITLE_PROMPT} ${userMessage}`);

    let title = typeof response.content === 'string'
      ? response.content
      : '';

    // Clean up the title
    title = title
      .trim()
      .replace(/^["']|["']$/g, '') // Remove quotes
      .replace(/\n.*/g, '')        // Take only first line
      .slice(0, 50);               // Enforce max length

    // Fallback if empty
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
