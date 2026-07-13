// routes/sessions/startSession.ts
// POST /api/start-session — Called by frontend after auth.
// Creates per-user data directory, inits per-user SQLite, starts boot sandbox.

import type { FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { ensureUserDataDir } from '../../services/storage/storage.js';
import {
  createSession as smCreateSession,
  canCreateNewSession,
  getSession as smGetSession,
} from '../../services/session/sessionManager.js';
import { globalState, type SessionState } from '../../state.js';
import { generateSandboxSystemPrompt } from '../../services/session/systemPrompt.js';
import { getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { getDynamicDefaults } from '../../config/modelConfig.js';
import { createLogger } from '../../utils/logger.js';
import { event } from '../../services/analytics/index.js';

const log = createLogger('START_SESSION');

interface StartResult {
  sessionId: string;
  username: string;
  alreadyActive: boolean;
}

// Promise-based per-user lock. Concurrent start-session calls for the same
// user await the SAME in-flight promise instead of one of them being told
// "session already starting" with a 409 (which used to leave the frontend in
// a broken state where follow-up /api/sessions/* requests would land before
// the boot server was ready).
const inFlightStarts = new Map<string, Promise<StartResult>>();

const isBootSessionId = (sessionId: string): boolean => sessionId.startsWith('boot-');

const findReusableSessionForUser = (userId: string): SessionState | null => {
  for (const [sessionId, sessionState] of globalState.sessions) {
    if (
      !isBootSessionId(sessionId) &&
      sessionState.userId === userId &&
      !sessionState.isShuttingDown
    ) {
      return sessionState;
    }
  }
  return null;
};

// Exported so the subscription connect flow can re-warm a fresh boot server
// after saving a token — a sub's OAuth credential only takes effect on a server
// SPAWNED after the token lands in auth.json (auth.set on a running server does
// not fully apply it), so the next chat must adopt a freshly-spawned boot.
export const performStart = async (userId: string, username: string): Promise<StartResult> => {
  ensureUserDataDir(username);

  if (!canCreateNewSession()) {
    throw Object.assign(new Error('Maximum concurrent sessions reached'), { httpCode: 503 });
  }

  const bootSessionId = `boot-${crypto.randomUUID()}`;
  const sessionState = await smCreateSession({
    sessionId: bootSessionId,
    userId,
    username,
    sandboxMode: true,
    // Boot servers are only ever adopted by the desktop app / overlay, so gate
    // bash behind Allow/Deny approval (default No Access) from the start.
    gateBash: true,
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
    const sandboxPrompt = generateSandboxSystemPrompt(sessionState.sandboxPath, defaultModel, firstProvider);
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

  return { sessionId: bootSessionId, username, alreadyActive: false };
};

export const startSessionRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;

  if (!userId || !username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  const reusableSession = findReusableSessionForUser(userId);
  if (reusableSession) {
    return { sessionId: reusableSession.sessionId, username, alreadyActive: true };
  }

  // If a boot server already exists for this user, reuse it
  const existingBootId = globalState.bootSessionId;
  if (existingBootId) {
    const existing = smGetSession(existingBootId);
    if (existing && existing.userId === userId) {
      return { sessionId: existingBootId, username, alreadyActive: true };
    }
  }

  // Concurrent caller for the same user — await the in-flight start instead
  // of returning 409. Both callers receive the same boot session ID.
  let pending = inFlightStarts.get(userId);
  if (!pending) {
    pending = performStart(userId, username).finally(() => {
      inFlightStarts.delete(userId);
    });
    inFlightStarts.set(userId, pending);
  }

  try {
    return await pending;
  } catch (err: any) {
    log.error(`Failed for ${username}:`, err);
    const code = typeof err?.httpCode === 'number' ? err.httpCode : 500;
    return reply.code(code).send({
      error: code === 503 ? 'Maximum concurrent sessions reached' : 'Failed to start session',
    });
  }
};
