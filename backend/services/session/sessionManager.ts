// services/session/sessionManager.ts

import net from 'net';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import {
  OPENCODE_BASE_PORT,
  MAX_CONCURRENT_SESSIONS,
  AGENT_OPENCODE_BASE_PORT,
  MAX_AGENT_SESSIONS,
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
import { getAllProviderKeys, KEYLESS_PROVIDERS } from '../storage/apiKeys.js';
import { getAllSubscriptionTokens } from '../storage/subscriptions.js';
import { injectSubscriptionToken } from './subscriptionAuth.js';
import { isLocalProvider } from '../storage/localEndpoints.js';
import { resolveAllBashApprovals } from '../../listeners/bashApproval.js';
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
  // Gate agent bash execution behind per-command Allow/Deny approval. Set true
  // ONLY by the desktop-app + overlay spawn paths; channels/extension leave it
  // false so their bash keeps running unprompted exactly as today.
  gateBash?: boolean;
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

  // Local endpoints (Ollama etc.) and the opencode Zen/Go gateway are keyless by
  // design, so a missing key there is expected, not a misconfiguration to warn about.
  if (
    provider &&
    providerKeys.length === 0 &&
    !isLocalProvider(provider, username) &&
    !KEYLESS_PROVIDERS.has(provider)
  ) {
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

  // Seed any "bring your own subscription" OAuth tokens (ChatGPT / Copilot / Grok)
  // the same way as API keys. opencode refreshes these from its auth.json, but a
  // fresh server starts with an empty auth.json, so we re-inject the stored token here.
  const subscriptionTokens = getAllSubscriptionTokens(username);
  if (subscriptionTokens.length > 0 && sessionState.client) {
    await Promise.allSettled(
      subscriptionTokens.map(async ({ id, access, refresh, expires }) => {
        await injectSubscriptionToken(sessionState.client!, id, { access, refresh, expires });
        log.info(`Injected subscription: ${id} for session ${sessionState.sessionId}`);
      }),
    );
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
    gateBash = false,
  } = options;

  const port = await allocatePort();

  // Every step after allocatePort can throw (spawn, authenticate, opencode handshake)
  // and without rollback the port sits reserved forever, the child keeps running, and
  // the empty sandbox stays on disk. With MAX_CONCURRENT_SESSIONS=5 a handful of
  // failed creates silently drains the pool — guard every resource we acquire.
  let sandboxPath: string | null = null;
  let sessionState: SessionState | null = null;

  try {
    // Every session gets a sandbox dir — sandbox-mode uses it as the working
    // directory; folder-mode uses it as a session-scoped scratch space that
    // generated images and channel attachments live in. The agent's bash can
    // `cp` from this absolute path without touching the user's connected folder.
    sandboxPath = getSandboxPath(username, explicitSandboxPath);
    fs.mkdirSync(sandboxPath, { recursive: true });

    sessionState = createSessionState(
      sessionId,
      port,
      sandboxMode,
      folderPath,
      sandboxPath,
    );
    sessionState.userId = userId;
    sessionState.username = username;
    sessionState.bashGated = gateBash;
    if (model) sessionState.currentModel = model;
    if (provider) sessionState.currentProvider = provider;

    // Snapshot before spawn: a key saved after this is not in the server's env.
    sessionState.liveKeys = new Map(getAllProviderKeys(username).map((k) => [k.id, k.apiKey]));
    const workingDirectory = getSessionWorkingDirectory(sandboxMode, folderPath, sandboxPath);

    const serverUrl = await startOpencodeServer(sessionState, workingDirectory, sandboxMode);
    log.info(`OpenCode server for ${sessionId} at ${serverUrl} (port ${port})`);

    createClient(sessionState, serverUrl);
    await authenticateSessionProviders(sessionState, username, provider);

    const opencodeSession = await retryWithBackoff(async () => {
      return await createOpencodeSession(sessionState!, 'Session');
    }, DEFAULT_RETRY_ATTEMPTS, DEFAULT_RETRY_DELAY_MS);
    log.info(`OpenCode session created: ${opencodeSession.id} for ${sessionId}`);

    globalState.sessions.set(sessionId, sessionState);

    return sessionState;
  } catch (err) {
    log.error(`createSession failed for ${sessionId}, rolling back: ${(err as Error)?.message || err}`);
    // Kill the spawned child first so its close handler also releases the
    // port; our explicit releasePort below is idempotent belt-and-suspenders
    // for the case where the spawn never completed.
    if (sessionState?.serverProcess) {
      try { await killSessionServer(sessionState); } catch { /* best effort */ }
    }
    releasePort(port);
    if (sandboxPath) {
      try { fs.rmSync(sandboxPath, { recursive: true, force: true }); } catch { /* best effort */ }
    }
    // Don't leave a half-created session in the map.
    globalState.sessions.delete(sessionId);
    throw err;
  }
};

export const getSession = (sessionId: string): SessionState | undefined => {
  return globalState.sessions.get(sessionId);
};

export const getSessionByOpencodeSessionId = (opencodeSessionId: string): SessionState | undefined => {
  for (const [, sessionState] of globalState.sessions) {
    if (sessionState.opencodeSession?.id === opencodeSessionId) return sessionState;
  }
  return undefined;
};

/**
 * Resolve a session from the id the opencode CHILD process knows — i.e. the
 * value frozen into CRUX_SESSION_ID at spawn, which is `spawnSessionId`. After
 * reassignSessionId() the map is re-keyed under the new `sessionId`, so a plain
 * getSession(spawnId) misses. Match spawnSessionId first, then fall back to the
 * current id (covers sessions that were never reassigned).
 */
export const getSessionBySpawnId = (spawnSessionId: string): SessionState | undefined => {
  for (const [, sessionState] of globalState.sessions) {
    if (sessionState.spawnSessionId === spawnSessionId) return sessionState;
  }
  return globalState.sessions.get(spawnSessionId);
};

/** Find the unadopted boot server (created at startup, not yet claimed by a real chat). */
export const getBootSession = (): SessionState | undefined => {
  if (!globalState.bootSessionId) return undefined;
  return globalState.sessions.get(globalState.bootSessionId);
};

/** Atomically grab and clear the boot session pointer.
 *  Prevents concurrent requests from racing to adopt the same boot server.
 *
 *  Cross-tenant guard: the boot server was pre-warmed with the starter user's
 *  provider config, API keys / subscription OAuth tokens (in its auth.json), and
 *  a sandbox path under that user's dir. When a `callerId` is supplied (the chat
 *  adoption path), only the owning user — or an unowned boot server — may adopt
 *  it. On mismatch we leave the pointer INTACT and return undefined so the caller
 *  spawns their own fresh server and the rightful owner can still claim it.
 *  Callers that pass no `callerId` (teardown paths) claim unconditionally. */
export const claimBootSession = (callerId?: string): SessionState | undefined => {
  if (!globalState.bootSessionId) return undefined;
  const session = globalState.sessions.get(globalState.bootSessionId);
  if (session && session.userId && callerId && session.userId !== callerId) {
    return undefined;
  }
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

  // Fail any bash command still waiting on user approval so its awaiting
  // promise (opencode handler / fenced loop) unblocks instead of leaking.
  resolveAllBashApprovals(sessionState, 'deny');

  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
    sessionState.eventAbortController = null;
  }

  // Signal the close handler in opencode.ts that this exit is intentional, so
  // it doesn't emit OPENCODE_CRASHED or mark assistant messages as interrupted
  // for a user-initiated tab close.
  sessionState.isShuttingDown = true;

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
    log.debug(`Stopped ${stoppedSessionCount} session(s)`);  // userId dropped - PII
  }

  return stoppedSessionCount;
};

export const canCreateNewSession = (): boolean => {
  return globalState.sessions.size < MAX_CONCURRENT_SESSIONS;
};

// ── Port reconciliation loop ─────────────────────────────────────────────
// Catches leaks that slipped past the explicit release paths — e.g., an
// exception thrown between allocatePort and the close-handler attaching, or
// a sessionState getting GC'd without its close-handler ever firing. Without
// this sweep, such a leak sits in usedPorts forever and slowly drains the
// pool until restart.
const PORT_RECONCILE_INTERVAL_MS = 60_000;
let reconcileTimer: NodeJS.Timeout | null = null;

const isProcessAlive = (pid: number | undefined): boolean => {
  if (!pid) return false;
  try {
    // Signal 0 doesn't send anything, just checks if the pid exists + is
    // reachable by our process. Throws ESRCH if dead, EPERM if alive but
    // not ours (still alive for our purposes).
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
};

const reconcilePorts = (): void => {
  const orphaned: number[] = [];

  outer: for (const port of globalState.usedPorts) {
    for (const [, state] of globalState.sessions) {
      if (state.port === port && isProcessAlive(state.serverProcess?.pid)) {
        continue outer;
      }
    }
    orphaned.push(port);
  }

  for (const port of orphaned) {
    log.warn(`Reconciler: port ${port} has no live session - releasing`);
    globalState.usedPorts.delete(port);
  }
};

export const startPortReconciler = (): void => {
  if (reconcileTimer) return;
  reconcileTimer = setInterval(reconcilePorts, PORT_RECONCILE_INTERVAL_MS);
};

export const stopPortReconciler = (): void => {
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
};

/**
 * On startup, reclaim any ports in the OpenCode pool that are still held by
 * zombie children from a prior crashed run (SIGKILL / power loss / OOM skip
 * all cleanup). Only kills processes whose command name looks like opencode
 * — an unrelated dev server on the same port is left alone with a warning.
 *
 * Safe to call every boot; a clean environment just returns immediately.
 */
export const sweepStaleOpencodePorts = async (): Promise<void> => {
  const isWindows = process.platform === 'win32';

  // Sweep BOTH pools: the main desktop session pool (OPENCODE_BASE_PORT) and
  // the browser-extension agent pool (AGENT_OPENCODE_BASE_PORT). Previously
  // only the main range was swept, so extension OpenCode children orphaned by
  // a Crux crash/forced-quit kept 4100-4102 locked and the next boot failed
  // with "No available ports for browser extension agent session" the moment
  // the user opened the sidepanel.
  const portsToSweep: number[] = [
    ...Array.from({ length: MAX_CONCURRENT_SESSIONS }, (_, i) => OPENCODE_BASE_PORT + i),
    ...Array.from({ length: MAX_AGENT_SESSIONS }, (_, i) => AGENT_OPENCODE_BASE_PORT + i),
  ];

  for (const port of portsToSweep) {
    if (await isPortAvailable(port)) continue;

    log.warn(`Port ${port} busy at startup - checking for zombie opencode`);
    try {
      if (isWindows) {
        // Windows: netstat → pid → tasklist → taskkill
        const netstat = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
        const pidMatch = netstat.match(/LISTENING\s+(\d+)/);
        if (!pidMatch) continue;
        const pid = pidMatch[1];
        const task = execSync(`tasklist /FI "PID eq ${pid}" /NH`, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
        if (!/opencode/i.test(task)) {
          log.warn(`Port ${port} held by non-opencode process (pid ${pid}) - leaving alone`);
          continue;
        }
        execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' });
        log.info(`Port ${port}: killed zombie opencode (pid ${pid})`);
      } else {
        // macOS/Linux: lsof → pid → ps → kill
        const pidsRaw = execSync(`lsof -ti:${port}`, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (!pidsRaw) continue;
        for (const pid of pidsRaw.split('\n').filter(Boolean)) {
          try {
            const comm = execSync(`ps -p ${pid} -o comm=`, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            if (/opencode/i.test(comm)) {
              execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
              log.info(`Port ${port}: killed zombie opencode (pid ${pid})`);
            } else {
              log.warn(`Port ${port} held by non-opencode process (${comm}, pid ${pid}) - leaving alone`);
            }
          } catch { /* process already gone */ }
        }
      }
    } catch (err) {
      log.debug(`Port ${port} sweep: ${(err as Error)?.message || err}`);
    }
  }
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
