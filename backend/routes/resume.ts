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
import { SANDBOX_PATH } from '../config.js';
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../services/systemPrompt.js';
import { getProviderKey, getAllProviderKeys } from '../services/apiKeys.js';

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

  const apiKey = getProviderKey(provider);
  if (!apiKey) {
    return reply.code(400).send({
      error: `No API key configured for "${provider}". Add one in Settings > Models.`,
    });
  }

  try {
    // Fetch session from database
    const dbSession = await getSession(sessionId);
    if (!dbSession) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    const { folderPath, mode } = dbSession;

    // Kill existing server before resuming
    await killServer();

    // Clear stale state from any previous session
    resetMessageTracking();
    clearAllPendingMessages();
    console.log(`[RESUME] Cleared previous session state`);

    // Determine which folder to use
    const targetFolder = folderPath || SANDBOX_PATH;
    const isSandbox = !folderPath;

    // Start CLI server with the appropriate folder and mode
    const serverUrl = await startOpencodeServer(targetFolder, isSandbox);
    console.log(`[RESUME] OpenCode server running at ${serverUrl}`);

    // Create client and authenticate all stored providers
    createClient(serverUrl);
    const allKeys = getAllProviderKeys();
    for (const { id, apiKey: key } of allKeys) {
      try {
        await authenticate(id, key);
        console.log(`[RESUME] Authenticated provider: ${id}`);
      } catch (err) {
        console.error(`[RESUME] Failed to authenticate provider ${id}:`, err);
      }
    }

    // Set current session ID for event handlers
    state.currentSessionId = sessionId;
    state.isSandboxMode = isSandbox;
    state.currentFolderPath = folderPath;
    state.currentModel = model;
    state.currentProvider = provider;

    // Try to resume existing OpenCode session if we have one stored
    const storedOpencodeSessionId = dbSession.opencodeSessionId;
    const storedProjectId = dbSession.opencodeProjectId;
    let opencodeSessionId: string;
    let opencodeProjectId: string | null = storedProjectId;
    let isResumedSession = false;

    console.log(`[RESUME] Stored OpenCode data - sessionId: ${storedOpencodeSessionId}, projectId: ${storedProjectId}`);

    if (storedOpencodeSessionId) {
      console.log(`[RESUME] Attempting to resume OpenCode session: ${storedOpencodeSessionId}`);

      const existingSession = await getOpencodeSession(storedOpencodeSessionId);

      if (existingSession) {
        // Session exists in OpenCode - use it directly (full context preserved)
        opencodeSessionId = existingSession.id;
        opencodeProjectId = (existingSession as any).projectID || storedProjectId;
        isResumedSession = true;
        state.session = existingSession;
        console.log(`[RESUME] Successfully resumed OpenCode session: ${opencodeSessionId} (projectId: ${opencodeProjectId})`);
      } else {
        // Session not found in OpenCode - create fresh session
        console.log(`[RESUME] OpenCode session not found (stored projectId: ${storedProjectId}), creating fresh session`);
        const newSession = await createOpencodeSession();
        opencodeSessionId = newSession.id;
        opencodeProjectId = (newSession as any).projectID || null;

        // Inject appropriate system prompt for fresh session
        if (state.client) {
          const systemPrompt = isSandbox
            ? generateSandboxSystemPrompt(model, provider)
            : generateSystemPrompt(folderPath!, model, provider);

          await state.client.session.prompt({
            path: { id: opencodeSessionId },
            body: {
              noReply: true,
              parts: [{ type: 'text', text: systemPrompt }],
            },
          });
          console.log(`[RESUME] System prompt injected (${isSandbox ? 'sandbox' : 'full'} mode)`);
        }

        // Update DB with new OpenCode session ID and projectId
        await updateSession(sessionId, {
          opencodeSessionId,
          opencodeProjectId,
        });
        console.log(`[RESUME] Updated DB with new OpenCode session: ${opencodeSessionId}, projectId: ${opencodeProjectId}`);
      }
    } else {
      // No stored session - create new
      console.log(`[RESUME] No stored OpenCode session, creating new`);
      const newSession = await createOpencodeSession();
      opencodeSessionId = newSession.id;
      opencodeProjectId = (newSession as any).projectID || null;

      // Inject appropriate system prompt
      if (state.client) {
        const systemPrompt = isSandbox
          ? generateSandboxSystemPrompt(model, provider)
          : generateSystemPrompt(folderPath!, model, provider);

        await state.client.session.prompt({
          path: { id: opencodeSessionId },
          body: {
            noReply: true,
            parts: [{ type: 'text', text: systemPrompt }],
          },
        });
        console.log(`[RESUME] System prompt injected (${isSandbox ? 'sandbox' : 'full'} mode)`);
      }

      // Update DB with new OpenCode session ID and projectId
      await updateSession(sessionId, {
        opencodeSessionId,
        opencodeProjectId,
      });
      console.log(`[RESUME] Stored new OpenCode session: ${opencodeSessionId}, projectId: ${opencodeProjectId}`);
    }

    // Start listening to events
    startEventListener();

    console.log(`[RESUME] Session ${sessionId} resumed (${isSandbox ? 'sandbox' : 'folder'} mode)`);

    return {
      success: true,
      sessionId,
      opencodeSessionId,
      opencodeProjectId,
      mode: isSandbox ? 'sandbox' : 'opencode',
      folderPath: folderPath || null,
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
