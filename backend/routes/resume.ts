// routes/resume.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  startOpencodeServer,
  createClient,
  authenticate,
  createSession as createOpencodeSession,
  getSession as getOpencodeSession,
  killServer,
} from '../services/opencode.js';
import { startEventListener } from '../listeners/index.js';
import { state } from '../state.js';
import { resetMessageTracking } from '../listeners/messageHandlers.js';
import { clearAllPendingMessages } from '../utils/messageStateHelpers.js';
import { getSession, updateSession } from '../services/database.js';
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

    // Set current session ID for event handlers
    state.currentSessionId = sessionId;

    // Try to resume existing OpenCode session if we have one stored
    const storedOpencodeSessionId = dbSession.opencodeSessionId;
    let opencodeSessionId: string;
    let isResumedSession = false;

    if (storedOpencodeSessionId) {
      console.log(`[RESUME] Attempting to resume OpenCode session: ${storedOpencodeSessionId}`);

      const existingSession = await getOpencodeSession(storedOpencodeSessionId);

      if (existingSession) {
        // Session exists in OpenCode - use it directly (full context preserved)
        opencodeSessionId = existingSession.id;
        isResumedSession = true;
        // IMPORTANT: Set state.session so chat route can use it
        state.session = existingSession;
        console.log(`[RESUME] Successfully resumed OpenCode session: ${opencodeSessionId}`);
      } else {
        // Session not found in OpenCode - create fresh session
        console.log(`[RESUME] OpenCode session not found, creating fresh session`);
        const newSession = await createOpencodeSession();
        opencodeSessionId = newSession.id;

        // Update DB with new OpenCode session ID
        await updateSession(sessionId, { opencodeSessionId });
      }
    } else {
      // No stored session - create new
      console.log(`[RESUME] No stored OpenCode session, creating new`);
      const newSession = await createOpencodeSession();
      opencodeSessionId = newSession.id;

      // Update DB with new OpenCode session ID
      await updateSession(sessionId, { opencodeSessionId });
    }

    // Start listening to events
    startEventListener();

    console.log(`[RESUME] Session ${sessionId} fully resumed with OpenCode`);

    return {
      success: true,
      sessionId,
      opencodeSessionId,
      mode: 'opencode',
      folderPath,
      resumed: isResumedSession,
      message: isResumedSession
        ? 'Session resumed with full OpenCode context'
        : 'Fresh OpenCode session created',
    };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
