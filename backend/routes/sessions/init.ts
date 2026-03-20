// routes/init.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { startEventListener } from '../../listeners/index.js';
import { globalState } from '../../state.js';
import { createSession as createDbSession } from '../../services/storage/database.js';
import { generateSystemPrompt } from '../../services/session/systemPrompt.js';
import { ulid } from 'ulid';
import { registerProject } from '../../services/skills/projectRegistry.js';
import { deploySkillsToProject } from '../../services/skills/customSkills.js';
import { getProviderKey } from '../../services/storage/apiKeys.js';
import {
  createSession as smCreateSession,
  canCreateNewSession,
} from '../../services/session/sessionManager.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('INIT');

interface InitBody {
  folderPath: string;
  provider?: string;
  model?: string;
}

export const initRoute = async (req: FastifyRequest<{ Body: InitBody }>, reply: FastifyReply) => {
  const { folderPath, provider, model } = req.body;

  if (!folderPath) {
    return reply.code(400).send({ error: 'folderPath is required' });
  }

  if (!provider || !model) {
    return reply.code(400).send({ error: 'provider and model are required' });
  }

  const initSlug = (req as any).authUser?.slug;
  const apiKey = getProviderKey(provider, initSlug);
  if (!apiKey) {
    return reply.code(400).send({
      error: `API key is not set`,
    });
  }

  if (!canCreateNewSession()) {
    return reply.code(429).send({ error: 'Maximum concurrent sessions reached. Close a session first.' });
  }

  // Extract authenticated user
  const userId = (req as any).authUser?.id || null;
  const username = (req as any).authUser?.slug;
  if (!userId || !username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  try {
    // Register project folder in the project registry
    registerProject(folderPath, username);

    // Deploy matching custom skills to .opencode/skills/ before OpenCode spawns
    await deploySkillsToProject(folderPath, username);

    // Create NEW database session for this folder
    const newSessionId = ulid();

    // Create session via SessionManager (spawns OpenCode, authenticates, etc.)
    const sessionState = await smCreateSession({
      sessionId: newSessionId,
      userId,
      username,
      folderPath,
      sandboxMode: false,
      provider,
      model,
    });

    log.info('OpenCode server running, session created');

    // Create database session (with userId for per-user isolation)
    await createDbSession(newSessionId, 'opencode', folderPath, null, userId);
    log.debug(`New database session created: ${newSessionId}`);

    // Store the OpenCode session ID and projectID in the database for resumption
    const opencodeProjectId = (sessionState.opencodeSession as any)?.projectID || null;
    const { updateSession } = await import('../../services/storage/database.js');
    await updateSession(newSessionId, {
      opencodeSessionId: sessionState.opencodeSession!.id,
      opencodeProjectId,
    });
    log.debug(`Stored OpenCode session ID: ${sessionState.opencodeSession!.id}, projectID: ${opencodeProjectId}`);

    // Set as active session
    globalState.activeSessionId = newSessionId;

    // Inject full system prompt (with file operation permissions)
    const systemPrompt = generateSystemPrompt(folderPath, model, provider);
    if (sessionState.client) {
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession!.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: systemPrompt }],
        },
      });
      log.debug('System prompt injected');
    }

    // Start listening to events
    startEventListener(sessionState);

    log.info(`Folder connected: ${folderPath}`);

    return {
      success: true,
      sessionId: newSessionId,
      opencodeSessionId: sessionState.opencodeSession!.id,
      opencodeProjectId,
      folderPath,
      mode: 'opencode',
    };
  } catch (error) {
    log.error('Init failed:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
