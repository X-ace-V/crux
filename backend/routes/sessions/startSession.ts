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
import { createLogger } from '../../utils/logger.js';
import { event } from '../../services/analytics/index.js';

const log = createLogger('START_SESSION');

// ── Timing ──
const CONCURRENT_START_WAIT_MS = 2_000;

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

  // If a boot server already exists for this user, reuse it
  const existingBootId = globalState.bootSessionId;
  if (existingBootId) {
    const existing = smGetSession(existingBootId);
    if (existing && existing.userId === userId) {
      return {
        sessionId: existingBootId,
        username,
        alreadyActive: true,
      };
    }
  }

  if (startingUsers.has(userId)) {
    await new Promise(resolve => setTimeout(resolve, CONCURRENT_START_WAIT_MS));
    const nowBoot = globalState.bootSessionId;
    if (nowBoot) {
      const existingSession = smGetSession(nowBoot);
      if (existingSession && existingSession.userId === userId) {
        return { sessionId: nowBoot, username, alreadyActive: true };
      }
    }
    return reply.code(409).send({ error: 'Session already starting' });
  }
  startingUsers.add(userId);

  ensureUserDataDir(username);
  await initDatabase(username);

  if (!canCreateNewSession()) {
    return reply.code(503).send({ error: 'Maximum concurrent sessions reached' });
  }

  const bootSessionId = `boot-${crypto.randomUUID()}`;

  try {
    const sessionState = await smCreateSession({
      sessionId: bootSessionId,
      userId,
      username,
      sandboxMode: true,
    });

    // username + sandboxPath both contain PII — info gets the opaque session ID, debug gets the path
    log.info(`Boot sandbox created: ${bootSessionId}`);
    log.debug(`Boot sandbox path: ${sessionState.sandboxPath}`);

    event.record('session.created', {
      mode: 'sandbox',
      source: 'main',
    }, {
      user_id: userId,
      session_id: bootSessionId,
    });

    const storedKeys = getAllProviderKeys(username);
    const { provider: firstProvider, model: defaultModel } = getDynamicDefaults(() => storedKeys);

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

    globalState.bootSessionId = bootSessionId;
    startEventListener(sessionState);

    startingUsers.delete(userId);
    return {
      sessionId: bootSessionId,
      username,
      alreadyActive: false,
    };
  } catch (err) {
    startingUsers.delete(userId);
    log.error(`Failed for ${username}:`, err);
    return reply.code(500).send({ error: 'Failed to start session' });
  }
};
