// routes/resume.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  startOpencodeServer,
  createClient,
  authenticate,
  createSession as createOpencodeSession,
  killServer,
} from '../services/opencode.js';
import { startEventListener } from '../listeners/index.js';
import { state } from '../state.js';
import { resetMessageTracking } from '../listeners/messageHandlers.js';
import { clearAllPendingMessages } from '../utils/messageStateHelpers.js';
import { getSession, updateSession, getRecentMessagesForContext } from '../services/database.js';
import { generateSystemPrompt } from '../services/systemPrompt.js';
import { restoreChatHistory } from '../services/langchain.js';

interface ResumeParams {
  id: string;
}

interface ResumeBody {
  provider?: string;
  model?: string;
}

export const resumeSessionRoute = async (
  req: FastifyRequest<{ Params: ResumeParams; Body: ResumeBody }>,
  reply: FastifyReply
) => {
  const { id: sessionId } = req.params;
  const { provider = 'google', model = 'gemini-2.5-flash' } = req.body || {};
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return reply.code(500).send({ error: 'GEMINI_API_KEY not set in .env file' });
  }

  try {
    // Fetch session from database
    const dbSession = await getSession(sessionId);
    if (!dbSession) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    const { folderPath, mode } = dbSession;

    // If session has no folder, set up for simple chat mode
    if (!folderPath) {
      state.currentSessionId = sessionId;
      
      // Restore chat history from database to LangChain memory
      if (dbSession.messages && dbSession.messages.length > 0) {
        const messagesToRestore = dbSession.messages.map((msg: any) => ({
          role: msg.role,
          content: msg.content || msg.finalText || '',
        }));
        restoreChatHistory(sessionId, messagesToRestore);
        console.log(`[RESUME] Restored ${messagesToRestore.length} messages for simple chat`);
      }
      
      console.log(`[RESUME] Session ${sessionId} resumed in simple mode (no folder)`);
      return {
        success: true,
        sessionId,
        mode: 'simple',
        message: 'Session resumed in simple chat mode',
      };
    }

    // --- OpenCode mode: full server spawn ---

    // Kill existing server if running
    killServer();

    // Clear stale state from any previous session
    resetMessageTracking();
    clearAllPendingMessages();
    console.log(`[RESUME] Cleared previous session state`);

    // Start CLI server with the stored folder path
    const serverUrl = await startOpencodeServer(folderPath);
    console.log(`[RESUME] CLI running at ${serverUrl}`);

    // Create client and authenticate
    createClient(serverUrl);
    await authenticate(provider, apiKey);

    const opencodeSession = await createOpencodeSession();

    // Update session with new OpenCode session ID
    await updateSession(sessionId, {
      mode: 'opencode',
      opencodeSessionId: opencodeSession.id,
    });

    console.log(`[RESUME] Linked session ${sessionId} to OpenCode session ${opencodeSession.id}`);

    // Set current session ID for event handlers
    state.currentSessionId = sessionId;

    // Inject system prompt
    const systemPrompt = generateSystemPrompt(folderPath, model, provider);
    if (state.client) {
      await state.client.session.prompt({
        path: { id: opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: systemPrompt }],
        },
      });
      console.log(`[RESUME] System prompt injected`);
    }

    // Inject conversation history from database (last 20 messages)
    const conversationHistory = await getRecentMessagesForContext(sessionId, 20);
    if (conversationHistory && state.client) {
      await state.client.session.prompt({
        path: { id: opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: conversationHistory }],
        },
      });
      console.log(`[RESUME] Conversation history injected from database`);
    }

    // Start listening to events
    startEventListener();

    console.log(`[RESUME] Session ${sessionId} fully resumed with OpenCode`);

    return {
      success: true,
      sessionId,
      opencodeSessionId: opencodeSession.id,
      mode: 'opencode',
      folderPath,
      message: 'Session resumed with OpenCode server',
    };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
