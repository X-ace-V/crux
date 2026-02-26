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
import { state } from '../state.js';
import { resetMessageTracking } from '../listeners/messageHandlers.js';
import { clearAllPendingMessages } from '../utils/messageStateHelpers.js';
import { createSession as createDbSession } from '../services/database.js';
import { generateSystemPrompt } from '../services/systemPrompt.js';
import { ulid } from 'ulid';
import { registerProject } from '../services/projectRegistry.js';
import { deploySkillsToProject } from '../services/customSkills.js';
import { getProviderKey, getAllProviderKeys } from '../services/apiKeys.js';

interface InitBody {
  folderPath: string;
  provider?: string;
  model?: string;
}

export const initRoute = async (req: FastifyRequest<{ Body: InitBody }>, reply: FastifyReply) => {
  const { folderPath, provider = 'google', model = 'gemini-2.5-flash' } = req.body;

  const apiKey = getProviderKey(provider);
  if (!apiKey) {
    return reply.code(400).send({
      error: `No API key configured for "${provider}". Add one in Settings > Models.`,
    });
  }

  if (!folderPath) {
    return reply.code(400).send({ error: 'folderPath is required' });
  }

  try {
    // Kill existing server (sandbox or previous folder)
    await killServer();

    // Clear any stale message state from previous session
    resetMessageTracking();
    clearAllPendingMessages();
    console.log('[INIT] Cleared previous session state');

    // Register project folder in the project registry
    registerProject(folderPath);

    // Deploy matching custom skills to .opencode/skills/ before OpenCode spawns
    await deploySkillsToProject(folderPath);

    // Start CLI server with user's folder
    const serverUrl = await startOpencodeServer(folderPath);
    console.log(`[INIT] OpenCode server running at ${serverUrl}`);

    // Create client and authenticate all stored providers
    createClient(serverUrl);
    const allKeys = getAllProviderKeys();
    for (const { id, apiKey: key } of allKeys) {
      try {
        await authenticate(id, key);
        console.log(`[INIT] Authenticated provider: ${id}`);
      } catch (err) {
        console.error(`[INIT] Failed to authenticate provider ${id}:`, err);
      }
    }

    // Create OpenCode session
    const opencodeSession = await createSession();
    console.log(`[INIT] OpenCode session created: ${opencodeSession.id}`);

    // Extract projectID from OpenCode session (git root commit hash or "global")
    const opencodeProjectId = (opencodeSession as any).projectID || null;
    console.log(`[INIT] OpenCode projectID: ${opencodeProjectId}`);

    // Create NEW database session for this folder
    // Each folder connection = new session (no reusing old sessions)
    const newSessionId = ulid();
    await createDbSession(newSessionId, 'opencode', folderPath);
    console.log(`[INIT] New database session created: ${newSessionId}`);

    // Store the OpenCode session ID and projectID in the database for resumption
    const { updateSession } = await import('../services/database.js');
    await updateSession(newSessionId, {
      opencodeSessionId: opencodeSession.id,
      opencodeProjectId: opencodeProjectId,
    });
    console.log(`[INIT] Stored OpenCode session ID: ${opencodeSession.id}, projectID: ${opencodeProjectId}`);

    // Update state
    state.currentSessionId = newSessionId;
    state.isSandboxMode = false;
    state.currentFolderPath = folderPath;
    state.currentModel = model;
    state.currentProvider = provider;

    // Inject full system prompt (with file operation permissions)
    const systemPrompt = generateSystemPrompt(folderPath, model, provider);
    if (state.client) {
      await state.client.session.prompt({
        path: { id: opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: systemPrompt }],
        },
      });
      console.log('[INIT] System prompt injected');
    }

    // Skills are loaded on-demand via find_skills and use_skill tools
    console.log('[INIT] Skills system ready (on-demand loading enabled)');

    // Start listening to events
    startEventListener();

    console.log(`[INIT] Folder connected: ${folderPath}`);
    console.log(`[INIT] Exited sandbox mode, now in full mode`);

    return {
      success: true,
      sessionId: newSessionId,
      opencodeSessionId: opencodeSession.id,
      opencodeProjectId,
      folderPath,
      mode: 'opencode',
    };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
