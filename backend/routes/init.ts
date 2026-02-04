// routes/init.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  startOpencodeServer,
  createClient,
  authenticate,
  createSession,
  killServer,
} from '../services/opencode.js';
import { startEventListener } from '../listeners/index.js';
import { getFullSkillsPrompt } from '../services/skills.js';
import { state } from '../state.js';
import { getChatHistory } from '../services/langchain.js';
import { getSession, updateSession, createSession as createDbSession } from '../services/database.js';
import { generateSystemPrompt } from '../services/systemPrompt.js';

interface InitBody {
  folderPath: string;
  provider?: string;
  model?: string;
  sessionId: string;
}

export const initRoute = async (req: FastifyRequest<{ Body: InitBody }>, reply: FastifyReply) => {
  const { folderPath, provider = 'google', model = 'gemini-2.5-flash', sessionId } = req.body;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return reply.code(500).send({ error: 'GEMINI_API_KEY not set in .env file' });
  }

  try {
    // Kill existing server if running
    killServer();

    // Start CLI server
    const serverUrl = await startOpencodeServer(folderPath);
    console.log(`[SERVER] CLI running at ${serverUrl}`);

    // Create client and authenticate
    createClient(serverUrl);
    await authenticate(provider, apiKey);

    const opencodeSession = await createSession();

    // Link to our database session
    if (sessionId) {
      let dbSession = await getSession(sessionId);
      
      if (!dbSession) {
        // Create if doesn't exist
        dbSession = await createDbSession(sessionId, 'opencode', folderPath);
      } else {
        // Update existing session to opencode mode
        await updateSession(sessionId, {
          mode: 'opencode',
          folderPath,
          opencodeSessionId: opencodeSession.id,
        });
      }
      
      console.log(`[SERVER] Linked session ${sessionId} to OpenCode session ${opencodeSession.id}`);
    }

    // Set current session ID for event handlers
    state.currentSessionId = sessionId;

    // ============================================
    // INJECT SYSTEM PROMPT FIRST (CRITICAL!)
    // This must be the FIRST thing in the context
    // ============================================
    const systemPrompt = generateSystemPrompt(folderPath, model, provider);
    if (state.client) {
      await state.client.session.prompt({
        path: { id: opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: systemPrompt }],
        },
      });
      console.log(`[SERVER] System prompt injected into session`);
    }

    // Inject skills into session context (after system prompt)
    const skillsPrompt = getFullSkillsPrompt();
    if (skillsPrompt && state.client) {
      await state.client.session.prompt({
        path: { id: opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: skillsPrompt }],
        },
      });
      console.log(`[SERVER] Skills injected into session`);
    }

    // Inject previous chat history for context continuity (after skills)
    const chatHistory = getChatHistory('default');
    if (chatHistory && state.client) {
      await state.client.session.prompt({
        path: { id: opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: chatHistory }],
        },
      });
      console.log(`[SERVER] Chat history injected into session`);
    }

    console.log(`[SERVER] Session ID: ${opencodeSession.id}`);

    // Start listening to events
    startEventListener();

    return { success: true, sessionId, opencodeSessionId: opencodeSession.id };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};