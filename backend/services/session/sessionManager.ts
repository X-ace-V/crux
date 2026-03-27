// services/sessionManager.ts
// Core orchestrator for multi-session OpenCode server management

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

/**
 * Test if a TCP port is available
 */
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

/**
 * Allocate a free port from the range [OPENCODE_BASE_PORT, OPENCODE_BASE_PORT + MAX_CONCURRENT_SESSIONS)
 */
const allocatePort = async (): Promise<number> => {
  for (let offset = 0; offset < MAX_CONCURRENT_SESSIONS; offset++) {
    const port = OPENCODE_BASE_PORT + offset;
    if (globalState.usedPorts.has(port)) continue;
    if (await isPortAvailable(port)) {
      globalState.usedPorts.add(port);
      return port;
    }
  }
  throw new Error('No available ports for new OpenCode session');
};

/**
 * Release a port back to the pool
 */
const releasePort = (port: number): void => {
  globalState.usedPorts.delete(port);
};

/**
 * Create a new session with its own OpenCode server process
 */
export const createSession = async (opts: {
  sessionId: string;
  userId: string;
  username: string;
  folderPath?: string | null;
  sandboxMode: boolean;
  sandboxPath?: string | null;
  provider?: string;
  model?: string;
}): Promise<SessionState> => {
  const { sessionId, userId, username, folderPath = null, sandboxMode, sandboxPath: explicitSandboxPath, provider, model } = opts;

  // Allocate a unique port
  const port = await allocatePort();

  // Determine sandbox path if sandbox mode (always per-user)
  let sandboxPath: string | null = null;
  if (sandboxMode) {
    const sandboxBaseDir = getUserPaths(username).sandboxesDir;
    sandboxPath = explicitSandboxPath || path.join(sandboxBaseDir, crypto.randomUUID());
    fs.mkdirSync(sandboxPath, { recursive: true });
  }

  // Create session state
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

  // Determine working directory
  const cwd = sandboxMode ? sandboxPath! : folderPath!;

  // Spawn OpenCode server on the allocated port
  const serverUrl = await startOpencodeServer(sessionState, cwd, sandboxMode);
  log.info(`OpenCode server for ${sessionId} at ${serverUrl} (port ${port})`);

  // Create SDK client
  createClient(sessionState, serverUrl);

  // Authenticate stored provider keys.
  // If a provider is already selected for this session, only auth that one.
  const storedKeys = getAllProviderKeys(username);

  // Fallback: if no stored keys, try GEMINI_API_KEY env var
  if (storedKeys.length === 0 && process.env.GEMINI_API_KEY) {
    storedKeys.push({ id: 'google', apiKey: process.env.GEMINI_API_KEY });
    log.debug('No stored keys, using GEMINI_API_KEY env var as fallback');
  }

  const authKeys = provider
    ? storedKeys.filter((key) => key.id === provider)
    : storedKeys;

  if (provider && authKeys.length === 0) {
    log.warn(`No API key found for selected provider ${provider} in session ${sessionId}`);
  }

  // Authenticate the needed providers in parallel
  const authResults = await Promise.allSettled(
    authKeys.map(async ({ id, apiKey }) => {
      await retryWithBackoff(async () => {
        await authenticate(sessionState, id, apiKey);
      }, 10, 500);
      return id;
    })
  );
  for (const result of authResults) {
    if (result.status === 'fulfilled') {
      log.info(`Authenticated provider: ${result.value} for session ${sessionId}`);
    } else {
      log.error(`Failed to authenticate provider:`, result.reason);
    }
  }

  // Create OpenCode session
  const opcodeSession = await retryWithBackoff(async () => {
    return await createOpencodeSession(sessionState, 'Session');
  }, 10, 500);
  log.info(`OpenCode session created: ${opcodeSession.id} for ${sessionId}`);

  // Register in global state
  globalState.sessions.set(sessionId, sessionState);

  return sessionState;
};

/**
 * Get a session by ID
 */
export const getSession = (sessionId: string): SessionState | undefined => {
  return globalState.sessions.get(sessionId);
};

/**
 * Get the active session
 */
export const getActiveSession = (): SessionState | undefined => {
  if (!globalState.activeSessionId) return undefined;
  return globalState.sessions.get(globalState.activeSessionId);
};

/**
 * Find any session with an active OpenCode client.
 * Falls back across all sessions when activeSessionId is stale or unset.
 */
export const getAnySessionWithClient = (): SessionState | undefined => {
  // Prefer the active session
  const active = getActiveSession();
  if (active?.client) return active;
  // Fall back to any session that has a live client
  for (const [, ss] of globalState.sessions) {
    if (ss.client) return ss;
  }
  return undefined;
};

/**
 * Reassign a session from one ID to another (e.g., boot-xxx → UUID on sandbox adoption).
 * Moves the session in the global Map and updates internal sessionId.
 * The sandbox directory is NOT renamed — the OpenCode server holds a lock on the CWD
 * (EBUSY on Windows). The sandboxPath in sessionState tracks the real folder regardless.
 */
export const reassignSessionId = (oldId: string, newId: string): boolean => {
  const session = globalState.sessions.get(oldId);
  if (!session) return false;

  // Update session's own ID
  session.sessionId = newId;

  // Move in Map
  globalState.sessions.delete(oldId);
  globalState.sessions.set(newId, session);

  // Update activeSessionId if it pointed to old ID
  if (globalState.activeSessionId === oldId) {
    globalState.activeSessionId = newId;
  }

  log.debug(`Reassigned session ID: ${oldId} -> ${newId}`);
  return true;
};

/**
 * Stop a session: kill its OpenCode process, release port, remove from map
 */
export const stopSession = async (sessionId: string): Promise<void> => {
  const sessionState = globalState.sessions.get(sessionId);
  if (!sessionState) return;

  // Fire-and-forget summary generation before cleanup
  const dbSession = await getDbSession(sessionId).catch(() => null);
  if (dbSession?.needsSummary && sessionState.username) {
    generateSessionSummary(
      sessionId,
      sessionState.currentProvider,
      sessionState.currentModel,
      sessionState.username,
    ).catch(err => log.error(`Summary failed:`, err));
  }

  // Abort event listener
  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
    sessionState.eventAbortController = null;
  }

  // Kill OpenCode server
  await killSessionServer(sessionState);

  // Release port
  releasePort(sessionState.port);

  // Remove from global sessions
  globalState.sessions.delete(sessionId);

  // Clear active if this was the active session
  if (globalState.activeSessionId === sessionId) {
    globalState.activeSessionId = null;
  }

  log.info(`Stopped session: ${sessionId}`);
};

/**
 * Stop all sessions (for graceful shutdown)
 */
export const stopAllSessions = async (): Promise<void> => {
  const sessionIds = Array.from(globalState.sessions.keys());
  for (const sessionId of sessionIds) {
    await stopSession(sessionId);
  }
  log.info(`All sessions stopped`);
};

/**
 * Stop all sessions belonging to a specific user (for logout cleanup)
 */
export const stopUserSessions = async (userId: string): Promise<number> => {
  let stopped = 0;
  for (const [sessionId, state] of globalState.sessions) {
    if (state.userId === userId) {
      await stopSession(sessionId);
      stopped++;
    }
  }
  if (stopped > 0) log.info(`Stopped ${stopped} session(s) for user ${userId}`);
  return stopped;
};

/**
 * Check if we can create a new session
 */
export const canCreateNewSession = (): boolean => {
  return globalState.sessions.size < MAX_CONCURRENT_SESSIONS;
};

/**
 * Retry a function with exponential backoff
 */
const retryWithBackoff = async <T>(
  fn: () => Promise<T>,
  maxRetries: number = 10,
  initialDelayMs: number = 500,
): Promise<T> => {
  let lastError: Error | null = null;

  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err as Error;
      const delay = initialDelayMs * Math.pow(1.5, i);
      log.debug(`Retry ${i + 1}/${maxRetries} in ${Math.round(delay)}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError || new Error('Max retries exceeded');
};
