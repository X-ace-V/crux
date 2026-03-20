// routes/sessions/startSession.ts
// POST /api/start-session — Called by frontend after auth.
// Creates per-user data directory, inits per-user SQLite, starts boot sandbox.

import type { FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { ensureUserDataDir } from '../../services/storage/storage.js';
import { initDatabase } from '../../services/storage/database.js';
import {
  createSession as smCreateSession,
  canCreateNewSession,
  getSession as smGetSession,
} from '../../services/session/sessionManager.js';
import { globalState } from '../../state.js';
import { startEventListener } from '../../listeners/index.js';
import { generateSandboxSystemPrompt } from '../../services/session/systemPrompt.js';
import { getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { getDynamicDefaults } from '../../config/modelConfig.js';
import { buildMCPConfig } from '../../services/mcp/mcp.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('START_SESSION');

// Prevent concurrent start-session calls from creating duplicate sandboxes
const startingUsers = new Set<string>();

export const startSessionRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;

  if (!userId || !username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  // If user already has an active boot sandbox, return it
  const existingSessionId = globalState.activeSessionId;
  if (existingSessionId) {
    const existing = smGetSession(existingSessionId);
    if (existing && existing.userId === userId) {
      return {
        sessionId: existingSessionId,
        sandboxPath: existing.sandboxPath,
        username,
        alreadyActive: true,
      };
    }
  }

  // Prevent duplicate concurrent calls for the same user
  if (startingUsers.has(userId)) {
    // Wait briefly for the first call to finish, then check again
    await new Promise(r => setTimeout(r, 2000));
    const nowActive = globalState.activeSessionId;
    if (nowActive) {
      const s = smGetSession(nowActive);
      if (s && s.userId === userId) {
        return { sessionId: nowActive, sandboxPath: s.sandboxPath, username, alreadyActive: true };
      }
    }
    return reply.code(409).send({ error: 'Session already starting' });
  }
  startingUsers.add(userId);

  // 1. Create per-user data directories
  ensureUserDataDir(username);

  // 2. Init per-user SQLite database
  await initDatabase(username);

  // 3. Check session capacity
  if (!canCreateNewSession()) {
    return reply.code(503).send({ error: 'Maximum concurrent sessions reached' });
  }

  // 4. Create boot sandbox session
  const bootSessionId = `boot-${crypto.randomUUID()}`;

  try {
    const sessionState = await smCreateSession({
      sessionId: bootSessionId,
      userId,
      username,
      sandboxMode: true,
    });

    log.info(`Boot sandbox created for ${username}: ${bootSessionId} → ${sessionState.sandboxPath}`);

    // 5. Determine default model from configured keys
    const storedKeys = getAllProviderKeys(username);
    const { provider: firstProvider, model: defaultModel } = getDynamicDefaults(() => storedKeys);

    // 6. Inject sandbox system prompt
    if (sessionState.client && sessionState.opencodeSession && firstProvider && defaultModel) {
      sessionState.currentProvider = firstProvider;
      sessionState.currentModel = defaultModel;
      const sandboxPrompt = generateSandboxSystemPrompt(defaultModel, firstProvider);
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: sandboxPrompt }],
        },
      });
      log.debug(`Sandbox system prompt injected for ${username}`);
    }

    // 7. Set as active session
    globalState.activeSessionId = bootSessionId;

    // 8. Start listening to events
    startEventListener(sessionState);

    startingUsers.delete(userId);
    return {
      sessionId: bootSessionId,
      sandboxPath: sessionState.sandboxPath,
      username,
      alreadyActive: false,
    };
  } catch (err) {
    startingUsers.delete(userId);
    log.error(`Failed for ${username}:`, err);
    return reply.code(500).send({ error: 'Failed to start session' });
  }
};
