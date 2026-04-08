// services/session/sessionManager.ts

import net from 'net';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  OPENCODE_BASE_PORT,
  MAX_CONCURRENT_SESSIONS,
  getUserPaths,
} from '../../config.js';
import {
  globalState,
  createSessionState,
  SessionState,
} from '../../state.js';
import {
  startOpencodeServer,
  createClient,
  authenticate,
  createSession as createOpencodeSession,
  killSessionServer,
} from './opencode.js';
import { getAllProviderKeys } from '../storage/apiKeys.js';
import { generateSessionSummary } from '../ai/dailySummary.js';
import { getSession as getDbSession } from '../storage/database.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SESSION_MGR');

const DEFAULT_RETRY_ATTEMPTS = 10;
const DEFAULT_RETRY_DELAY_MS = 500;
const GEMINI_PROVIDER_ID = 'google';

type CreateSessionOptions = {
  sessionId: string;
  userId: string;
  username: string;
  folderPath?: string | null;
  sandboxMode: boolean;
  sandboxPath?: string | null;
  provider?: string;
  model?: string;
};

// ── Helpers ──

const isPortAvailable = (port: number): Promise<boolean> => {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
};

const allocatePort = async (): Promise<number> => {
  for (let offset = 0; offset < MAX_CONCURRENT_SESSIONS; offset++) {
    const candidatePort = OPENCODE_BASE_PORT + offset;
    if (globalState.usedPorts.has(candidatePort)) continue;

    // Reserve eagerly BEFORE the async TCP check — prevents concurrent
    // allocatePort() calls from selecting the same port across await boundaries.
    globalState.usedPorts.add(candidatePort);

    if (await isPortAvailable(candidatePort)) {
      return candidatePort;
    }

    // Port occupied by an external process — release and try next
    globalState.usedPorts.delete(candidatePort);
  }
  throw new Error('No available ports for new OpenCode session');
};

const releasePort = (port: number): void => {
  globalState.usedPorts.delete(port);
};

const getSandboxPath = (
  username: string,
  explicitSandboxPath?: string | null,
): string => {
  const sandboxBaseDirectory = getUserPaths(username).sandboxesDir;
  return explicitSandboxPath || path.join(sandboxBaseDirectory, crypto.randomUUID());
};

const getSessionWorkingDirectory = (
  sandboxMode: boolean,
  folderPath: string | null,
  sandboxPath: string | null,
): string => {
  return sandboxMode ? sandboxPath! : folderPath!;
};

const getStoredProviderKeys = (username: string): { id: string; apiKey: string }[] => {
  const storedProviderKeys = getAllProviderKeys(username);

  if (storedProviderKeys.length === 0 && process.env.GEMINI_API_KEY) {
    storedProviderKeys.push({ id: GEMINI_PROVIDER_ID, apiKey: process.env.GEMINI_API_KEY });
    log.debug('No stored keys, using GEMINI_API_KEY env var as fallback');
  }

  return storedProviderKeys;
};

const getProviderKeysForSession = (
  username: string,
  provider?: string,
): { id: string; apiKey: string }[] => {
  const storedProviderKeys = getStoredProviderKeys(username);

  return provider
    ? storedProviderKeys.filter((providerKey) => providerKey.id === provider)
    : storedProviderKeys;
};

const authenticateSessionProviders = async (
  sessionState: SessionState,
  username: string,
  provider?: string,
): Promise<void> => {
  const providerKeys = getProviderKeysForSession(username, provider);

  if (provider && providerKeys.length === 0) {
    log.warn(`No API key found for selected provider ${provider} in session ${sessionState.sessionId}`);
  }

  const authenticationResults = await Promise.allSettled(
    providerKeys.map(async ({ id, apiKey }) => {
      await retryWithBackoff(async () => {
        await authenticate(sessionState, id, apiKey);
      }, DEFAULT_RETRY_ATTEMPTS, DEFAULT_RETRY_DELAY_MS);
      return id;
    }),
  );

  for (const authenticationResult of authenticationResults) {
    if (authenticationResult.status === 'fulfilled') {
      log.info(`Authenticated provider: ${authenticationResult.value} for session ${sessionState.sessionId}`);
    } else {
      log.error('Failed to authenticate provider:', authenticationResult.reason);
    }
  }
};

// ── Public API ──

export const createSession = async (options: CreateSessionOptions): Promise<SessionState> => {
  const {
    sessionId,
    userId,
    username,
    folderPath = null,
    sandboxMode,
    sandboxPath: explicitSandboxPath,
    provider,
    model,
  } = options;

  const port = await allocatePort();

  let sandboxPath: string | null = null;
  if (sandboxMode) {
    sandboxPath = getSandboxPath(username, explicitSandboxPath);
    fs.mkdirSync(sandboxPath, { recursive: true });
  }

  const sessionState = createSessionState(
    sessionId,
    port,
    sandboxMode,
    folderPath,
    sandboxPath,
  );
  sessionState.userId = userId;
  sessionState.username = username;
  if (model) sessionState.currentModel = model;
  if (provider) sessionState.currentProvider = provider;

  const workingDirectory = getSessionWorkingDirectory(sandboxMode, folderPath, sandboxPath);

  const serverUrl = await startOpencodeServer(sessionState, workingDirectory, sandboxMode);
  log.info(`OpenCode server for ${sessionId} at ${serverUrl} (port ${port})`);

  createClient(sessionState, serverUrl);
  await authenticateSessionProviders(sessionState, username, provider);

  const opencodeSession = await retryWithBackoff(async () => {
    return await createOpencodeSession(sessionState, 'Session');
  }, DEFAULT_RETRY_ATTEMPTS, DEFAULT_RETRY_DELAY_MS);
  log.info(`OpenCode session created: ${opencodeSession.id} for ${sessionId}`);

  globalState.sessions.set(sessionId, sessionState);

  return sessionState;
};

export const getSession = (sessionId: string): SessionState | undefined => {
  return globalState.sessions.get(sessionId);
};

/** Find the unadopted boot server (created at startup, not yet claimed by a real chat). */
export const getBootSession = (): SessionState | undefined => {
  if (!globalState.bootSessionId) return undefined;
  return globalState.sessions.get(globalState.bootSessionId);
};

/** Atomically grab and clear the boot session pointer.
 *  Prevents concurrent requests from racing to adopt the same boot server. */
export const claimBootSession = (): SessionState | undefined => {
  if (!globalState.bootSessionId) return undefined;
  const session = globalState.sessions.get(globalState.bootSessionId);
  globalState.bootSessionId = null;
  return session;
};

export const getAnySessionWithClient = (): SessionState | undefined => {
  for (const [, sessionState] of globalState.sessions) {
    if (sessionState.client) return sessionState;
  }
  return undefined;
};

export const reassignSessionId = (oldId: string, newId: string): boolean => {
  const sessionState = globalState.sessions.get(oldId);
  if (!sessionState) return false;

  sessionState.sessionId = newId;

  globalState.sessions.delete(oldId);
  globalState.sessions.set(newId, sessionState);

  // Boot server was adopted — clear the boot pointer
  if (globalState.bootSessionId === oldId) {
    globalState.bootSessionId = null;
  }

  log.debug(`Reassigned session ID: ${oldId} -> ${newId}`);
  return true;
};

export const stopSession = async (sessionId: string): Promise<void> => {
  const sessionState = globalState.sessions.get(sessionId);
  if (!sessionState) return;

  const dbSession = await getDbSession(sessionId).catch(() => null);
  if (dbSession?.needsSummary && sessionState.username) {
    generateSessionSummary(
      sessionId,
      sessionState.currentProvider,
      sessionState.currentModel,
      sessionState.username,
    ).catch(err => log.error(`Summary failed:`, err));
  }

  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
    sessionState.eventAbortController = null;
  }

  await killSessionServer(sessionState);
  releasePort(sessionState.port);
  globalState.sessions.delete(sessionId);

  if (globalState.bootSessionId === sessionId) {
    globalState.bootSessionId = null;
  }

  log.info(`Stopped session: ${sessionId}`);
};
export const stopAllSessions = async (): Promise<void> => {
  const sessionIds = Array.from(globalState.sessions.keys());
  for (const sessionId of sessionIds) {
    await stopSession(sessionId);
  }
  log.info(`All sessions stopped`);
};

export const stopUserSessions = async (userId: string): Promise<number> => {
  let stoppedSessionCount = 0;

  for (const [sessionId, sessionState] of globalState.sessions) {
    if (sessionState.userId === userId) {
      await stopSession(sessionId);
      stoppedSessionCount++;
    }
  }

  if (stoppedSessionCount > 0) {
    log.debug(`Stopped ${stoppedSessionCount} session(s)`);  // userId dropped — PII
  }

  return stoppedSessionCount;
};

export const canCreateNewSession = (): boolean => {
  return globalState.sessions.size < MAX_CONCURRENT_SESSIONS;
};

const retryWithBackoff = async <T>(
  operation: () => Promise<T>,
  maxRetries = DEFAULT_RETRY_ATTEMPTS,
  initialDelayMs = DEFAULT_RETRY_DELAY_MS,
): Promise<T> => {
  let lastError: Error | null = null;

  for (let attemptIndex = 0; attemptIndex < maxRetries; attemptIndex++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error as Error;
      const retryDelayMs = initialDelayMs * Math.pow(1.5, attemptIndex);
      log.debug(`Retry ${attemptIndex + 1}/${maxRetries} in ${Math.round(retryDelayMs)}ms...`);
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
  }

  throw lastError || new Error('Max retries exceeded');
};
