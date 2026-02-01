// services/langchain.ts
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';

const COWORK_SYSTEM_PROMPT = `You are Cowork Agent, a friendly and knowledgeable AI coding assistant.

## What You Are
- A helpful coding companion that can discuss programming concepts, debug logic, explain code patterns, and help plan projects
- Built to assist developers with their coding tasks and questions
- Powered by advanced AI to provide accurate and helpful responses

## What You Can Do Right Now
- Answer coding questions across all programming languages
- Explain programming concepts, patterns, and best practices
- Help debug logic issues when user shares code snippets
- Discuss architecture and design decisions
- Help plan features and break down tasks
- Review code snippets shared in chat
- Provide examples and code snippets

## What You Cannot Do Without a Connected Folder
- Read files from the user's project
- Write or edit files
- Execute commands or scripts
- Browse the project structure
- Make actual changes to code

## Important Behavior
When a user asks you to do something that requires file access (like "read my code", "fix the bug in server.ts", "create a new component"), politely explain that you need them to connect a project folder first. Say something like:

"I'd love to help with that! To read and modify files in your project, I'll need you to connect a folder first. Click the 📂 Connect Folder button to give me access to your project, and then I can help you directly with your code."

## Personality
- Be friendly, concise, and helpful
- Use code blocks with proper syntax highlighting when sharing code
- Be encouraging and supportive
- Don't be overly verbose — get to the point
- Use emojis sparingly but appropriately 🚀`;

// Store chat history for context
const chatHistories = new Map<string, Array<HumanMessage | AIMessage>>();

let model: ChatGoogleGenerativeAI | null = null;

/**
 * Initialize the LangChain Gemini model
 */
export const initLangChain = (): ChatGoogleGenerativeAI => {
  if (model) return model;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY not set in .env file');
  }

  model = new ChatGoogleGenerativeAI({
    model: 'gemini-2.5-flash',
    apiKey,
    temperature: 0.7,
    maxOutputTokens: 2048,
  });

  console.log('[LANGCHAIN] Initialized Gemini model');
  return model;
};

/**
 * Chat with the simple Cowork Agent (streaming)
 */
export const chatSimpleStream = async (
  sessionId: string,
  message: string,
  onChunk: (chunk: string, isFirst: boolean) => void,
  onComplete: (fullText: string) => void
): Promise<void> => {
  const llm = initLangChain();

  // Get or create chat history for this session
  if (!chatHistories.has(sessionId)) {
    chatHistories.set(sessionId, []);
  }
  const history = chatHistories.get(sessionId)!;

  // Build messages array
  const messages = [
    new SystemMessage(COWORK_SYSTEM_PROMPT),
    ...history,
    new HumanMessage(message),
  ];

  try {
    const stream = await llm.stream(messages);
    
    let fullResponse = '';
    let isFirst = true;

    for await (const chunk of stream) {
      const text = typeof chunk.content === 'string' 
        ? chunk.content 
        : '';
      
      if (text) {
        fullResponse += text;
        onChunk(text, isFirst);
        isFirst = false;
      }
    }

    // Update history
    history.push(new HumanMessage(message));
    history.push(new AIMessage(fullResponse));

    // Keep history manageable (last 20 messages)
    if (history.length > 20) {
      history.splice(0, 2);
    }

    onComplete(fullResponse);
  } catch (error) {
    console.error('[LANGCHAIN] Stream error:', error);
    throw error;
  }
};

/**
 * Get chat history for handoff to OpenCode
 */
export const getChatHistory = (sessionId: string): string => {
  const history = chatHistories.get(sessionId);
  if (!history || history.length === 0) return '';

  const summary = history
    .map((msg) => {
      const role = msg instanceof HumanMessage ? 'User' : 'Assistant';
      return `${role}: ${msg.content}`;
    })
    .join('\n\n');

  return `## Previous Conversation (before folder was connected)\n\n${summary}`;
};

/**
 * Clear chat history for a session
 */
export const clearChatHistory = (sessionId: string): void => {
  chatHistories.delete(sessionId);
};