// services/browser-extension/extensionSessionManager.ts

import net from 'net';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { createSessionState, type SessionState } from '../../state.js';
import { getOpencodeRuntimeEnv } from '../session/opencodeRuntime.js';
import { extensionState, getSessionForUser, type ExtensionSession } from './extensionState.js';
import { AGENT_OPENCODE_BASE_PORT, MAX_AGENT_SESSIONS, PORT, OPENCODE_CMD, getUserPaths } from '../../config.js';
import {
  createClient,
  authenticate,
  createSession as createOpencodeSession,
  getSession as getOpencodeSession,
  killSessionServer,
} from '../session/opencode.js';
import { getAllProviderKeys, getProviderKey } from '../storage/apiKeys.js';
import { buildProviderModelConfig } from '../../config/modelConfig.js';
import { generateBrowserSystemPrompt } from './browserPrompt.js';
import { buildMarkdownMemoryPrompt, ensureMarkdownMemoryFiles } from '../memory/markdownMemory.js';
import { startExtensionEventListener } from './extensionEventListener.js';
import {
  getSession as getDbSession,
  updateOpencodeSessionId,
  getMessagesPaginated,
  listSessionsPaginated,
} from './extensionDb.js';
import { killBridgeProcess, waitForBridge, isBridgeAlive } from '../mcp/chromeBridge.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { INTERNAL_API_SECRET, backendSecret, childProcessEnv } from '../../config/env.js';
import { event } from '../analytics/index.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';

const log = createLogger('EXT-SESSION-MGR');
const BROWSER_PLUGIN_URL = new URL('../../custom-plugin/browser-tools.ts', import.meta.url).href;
const OPENCODE_MCP_TIMEOUT_MS = 120000;
// Fallback resolve window if opencode's stdout never prints "http://". Healthy cold starts
// emit the URL within ~2s on dev machines; 4s covers the slow path without blocking first-
// message latency when stdout detection silently misses the match.
const OPENCODE_STARTUP_GRACE_MS = 4000;
const BRIDGE_INITIAL_RESPAWN_TIMEOUT_MS = 15000;
// Grace window for destroyExtensionSession to let an in-flight prompt unwind via abort()
// before we kill the opencode process. Without it the fetch dies mid-request and surfaces
// as "TypeError: fetch failed" in the chat handler.
const DESTROY_IN_FLIGHT_ABORT_GRACE_MS = 300;
const BRIDGE_READY_POLL_INTERVAL_MS = 500;
const EXTENSION_MCP_TIMEOUT_MS = 30000;

const PROVIDER_API_KEY_ENV_BY_ID: Record<string, string> = {
  google: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  xai: 'XAI_API_KEY',
  qwen: 'QWEN_API_KEY',
  moonshot: 'MOONSHOT_API_KEY',
  minimax: 'MINIMAX_API_KEY',
};

// Per-user session rotation — keyed by username
const currentSessionByUser = new Map<string, string>();
const previousSessionByUser = new Map<string, string>();

// In-flight warmup promises keyed by sessionId. Lets login/new-chat pre-spawn
// OpenCode in the background while the user is still reading/typing — when the
// first chat arrives, getOrCreateExtensionSession awaits the in-flight promise
// instead of duplicating the work.
const warmupInFlight = new Map<string, Promise<ExtensionSession>>();

const buildExtensionOpencodeConfig = (username?: string) => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    webfetch: 'allow',
    read: 'deny',
    write: 'deny',
    edit: 'deny',
    bash: 'deny',
    glob: 'deny',
    grep: 'deny',
    list: 'deny',
    patch: 'deny',
    notebook_edit: 'deny',
    external_directory: 'deny',
  },
  plugin: [BROWSER_PLUGIN_URL],
  mcp: {},
  provider: buildProviderModelConfig(username),
  agent: {},
  experimental: { mcp_timeout: OPENCODE_MCP_TIMEOUT_MS },
});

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
  for (let offset = 0; offset < MAX_AGENT_SESSIONS; offset++) {
    const port = AGENT_OPENCODE_BASE_PORT + offset;
    if (extensionState.usedPorts.has(port)) continue;
    if (await isPortAvailable(port)) {
      extensionState.usedPorts.add(port);
      return port;
    }
  }
  throw new Error('No available ports for browser extension agent session');
};

const getExtensionWorkDir = (username?: string): string => {
  if (!username) throw new Error('getExtensionWorkDir requires a username');
  const workDirectory = getUserPaths(username).browserAgentDir;
  fs.mkdirSync(workDirectory, { recursive: true });
  return workDirectory;
};

const startExtensionOpencodeServer = (
  sessionState: SessionState,
  workingDirectory: string,
  opencodeConfig: Record<string, any>,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (BROWSER mode)`);

    const providerApiKeyEnv: Record<string, string> = {};
    for (const { id, apiKey } of getAllProviderKeys(sessionState.username || undefined)) {
      const envName = PROVIDER_API_KEY_ENV_BY_ID[id];
      if (envName) providerApiKeyEnv[envName] = apiKey;
    }

    const serverProcess = spawn(OPENCODE_CMD, ['serve', '--port', port.toString()], {
      cwd: workingDirectory,
      shell: true,
      stdio: 'pipe',
      env: {
        ...childProcessEnv(),
        // Same Crux-private opencode tree as the main spawn — keep the extension's
        // opencode isolated from the user's global install too.
        ...getOpencodeRuntimeEnv(),
        ...providerApiKeyEnv,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfig),
        CRUX_SELECTED_MODEL: sessionState.currentModel || '',
        CRUX_SELECTED_PROVIDER: sessionState.currentProvider || '',
        CRUX_USERNAME: sessionState.username || '',
        CRUX_BACKEND_PORT: String(process.env.CRUX_BACKEND_PORT || process.env.PORT || 3000),
        // Agent skills shell out to Python — suppress __pycache__ generation.
        PYTHONDONTWRITEBYTECODE: '1',
        ...(backendSecret('OPENCODE_SERVER_PASSWORD') ? { OPENCODE_SERVER_PASSWORD: backendSecret('OPENCODE_SERVER_PASSWORD') } : {}),
      },
    });

    sessionState.serverProcess = serverProcess;
    let didResolve = false;

    serverProcess.stdout?.on('data', (stdoutChunk: Buffer) => {
      const stdoutText = stdoutChunk.toString();
      if (stdoutText.includes('http://') && !didResolve) {
        didResolve = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    });

    serverProcess.stderr?.on('data', (stderrChunk: Buffer) => {
      log.error(`Agent CLI error: ${stderrChunk.toString().substring(0, 200)}`);
    });

    serverProcess.on('close', (exitCode: number | null) => {
      // Intentional shutdown (destroyExtensionSession flipped isShuttingDown before signalling)
      // produces exitCode=null from the signal. Log at info so the access logs aren't littered
      // with warn-level lines for expected session rotation.
      if (sessionState.isShuttingDown) {
        log.info(`Agent OpenCode shut down cleanly for session ${sessionState.sessionId}`);
      } else {
        log.warn(`Agent OpenCode exited (code ${exitCode}) for session ${sessionState.sessionId}`);
      }
      sessionState.serverProcess = null;
      sessionState.client = null;
      extensionState.usedPorts.delete(sessionState.port);

      if (!didResolve && exitCode !== 0) {
        didResolve = true;
        reject(new Error(`Agent OpenCode exited with code ${exitCode}`));
      }
    });

    setTimeout(() => {
      if (!didResolve) {
        didResolve = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    }, OPENCODE_STARTUP_GRACE_MS);
  });
};

async function rotateActiveSession(username: string, newSessionId: string): Promise<void> {
  const currentId = currentSessionByUser.get(username) || null;
  const previousId = previousSessionByUser.get(username) || null;

  if (newSessionId === currentId) return;
  if (newSessionId === previousId) {
    currentSessionByUser.set(username, newSessionId);
    if (currentId) previousSessionByUser.set(username, currentId);
    return;
  }

  if (previousId && previousId !== currentId) {
    log.info(`Destroying previous session: ${previousId}`);
    await destroyExtensionSession(previousId);
  }

  if (currentId) previousSessionByUser.set(username, currentId);
  currentSessionByUser.set(username, newSessionId);
}

export const getOrCreateExtensionSession = async (
  sessionId: string,
  projectId: string,
  provider: string,
  model: string,
  username?: string,
  userId?: string | null,  // analytics correlation - UUID, not slug
): Promise<ExtensionSession> => {
  const existingSession = extensionState.sessions.get(sessionId);
  // Reject if session exists but belongs to a different user
  if (existingSession && username && existingSession.username && existingSession.username !== username) {
    throw new Error('Session belongs to a different user');
  }
  // Fast path: fully initialized session — just reconcile provider/model and return
  if (existingSession?.opencodeState?.client && existingSession.opencodeState.serverProcess) {
    if (provider && model && (existingSession.provider !== provider || existingSession.model !== model)) {
      existingSession.provider = provider;
      existingSession.model = model;
      const key = getProviderKey(provider, username);
      if (key && existingSession.opencodeState.client) {
        try {
          await authenticate(existingSession.opencodeState, provider, key);
        } catch (err: unknown) {
          log.warn(`Re-auth failed for ${provider}: ${errMsg(err)}`);
        }
      }
    }
    await rotateActiveSession(username || '', sessionId);
    return existingSession;
  }

  // Warmup-in-flight dedupe: if another caller (login hook, new-chat hook) is
  // already spawning this session, await their work instead of duplicating it.
  const inFlight = warmupInFlight.get(sessionId);
  if (inFlight) {
    const warmed = await inFlight;
    // Reconcile provider/model after warmup — warmup may have used placeholders
    if (provider && model && (warmed.provider !== provider || warmed.model !== model)) {
      warmed.provider = provider;
      warmed.model = model;
      const key = getProviderKey(provider, username);
      if (key && warmed.opencodeState?.client) {
        try {
          await authenticate(warmed.opencodeState, provider, key);
        } catch (err: unknown) {
          log.warn(`Post-warmup re-auth failed for ${provider}: ${errMsg(err)}`);
        }
      }
    }
    return warmed;
  }

  const warmup = performWarmup(sessionId, projectId, provider, model, username, userId);
  warmupInFlight.set(sessionId, warmup);
  warmup.finally(() => warmupInFlight.delete(sessionId));
  return warmup;
};

async function performWarmup(
  sessionId: string,
  projectId: string,
  provider: string,
  model: string,
  username?: string,
  userId?: string | null,
): Promise<ExtensionSession> {
  await rotateActiveSession(username || '', sessionId);

  log.info(`Creating extension session: ${sessionId} (${provider || '-'}/${model || '-'})`);

  const placeholderSession = extensionState.sessions.get(sessionId);
  const existingSseClients = placeholderSession?.sseClients || new Set();

  const port = await allocatePort();
  const sessionState = createSessionState(sessionId, port, false, null, null);
  sessionState.username = username || null;
  sessionState.currentModel = model;
  sessionState.currentProvider = provider;

  const extensionSession: ExtensionSession = {
    id: sessionId,
    projectId,
    name: 'Browser Session',
    title: null,
    engineName: provider,
    provider,
    model,
    username: username || '',
    userId: userId || null,
    opencodeState: sessionState,
    messages: [],
    sseClients: existingSseClients,
    activeRequestId: null,
    currentAssistantMessageId: null,
    sdkToDbMessageId: new Map(),
    streamBuffer: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  extensionState.sessions.set(sessionId, extensionSession);

  try {
    const workingDirectory = getExtensionWorkDir(username);
    const opencodeConfig = buildExtensionOpencodeConfig(username);
    const serverUrl = await startExtensionOpencodeServer(sessionState, workingDirectory, opencodeConfig);
    log.info(`Extension OpenCode server started on ${serverUrl}`);

    createClient(sessionState, serverUrl);

    const storedKeys = getAllProviderKeys(username);
    const authResults = await Promise.allSettled(
      storedKeys.map(async ({ id, apiKey }) => {
        await authenticate(sessionState, id, apiKey);
        return id;
      }),
    );
    const authedProviders = authResults
      .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
      .map((r) => r.value);
    log.info(`Authenticated providers: [${authedProviders.join(', ')}]`);

    let resumed = false;
    if (username) {
      const dbSession = getDbSession(username, sessionId);
      if (dbSession?.opencodeSessionId) {
        try {
          const existingOpencodeSession = await getOpencodeSession(sessionState, dbSession.opencodeSessionId);
          if (existingOpencodeSession) {
            sessionState.opencodeSession = existingOpencodeSession;
            extensionSession.title = dbSession.title;
            resumed = true;
            log.info(`Resumed OpenCode session ${dbSession.opencodeSessionId} for ${sessionId}`);
          }
        } catch {
          log.info(`Could not resume OpenCode session, creating fresh`);
        }
      }
    }

    if (!resumed) {
      await createOpencodeSession(sessionState, 'Browser Extension Session');

      event.record('session.created', {
        mode: 'extension',
        source: 'extension',
      }, {
        user_id: extensionSession.userId,
        session_id: sessionId,
      });

      if (sessionState.opencodeSession) {
        const prompt = generateBrowserSystemPrompt(model, provider);
        await sessionState.client!.session.prompt({
          path: { id: sessionState.opencodeSession.id },
          body: { noReply: true, parts: [{ type: 'text', text: prompt }] },
        });
        log.info('Browser system prompt injected');

        if (username) {
          ensureMarkdownMemoryFiles(username);
          const markdownMemoryPrompt = buildMarkdownMemoryPrompt(username);
          if (markdownMemoryPrompt) {
            await sessionState.client!.session.prompt({
              path: { id: sessionState.opencodeSession.id },
              body: { noReply: true, parts: [{ type: 'text', text: markdownMemoryPrompt }] },
            });
            sessionState.lastMarkdownMemoryPrompt = markdownMemoryPrompt;
            log.info('Browser Markdown memory injected');
          }

          const { messages } = getMessagesPaginated(username, sessionId, 50);
          if (messages.length > 0) {
            const historyText = messages
              .map(message => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.content}`)
              .join('\n\n');
            await sessionState.client!.session.prompt({
              path: { id: sessionState.opencodeSession.id },
              body: {
                noReply: true,
                parts: [{ type: 'text', text: `[Previous conversation context]\n${historyText}` }],
              },
            });
            log.info(`Injected ${messages.length} messages as context for ${sessionId}`);
          }
        }
      }

      if (username && sessionState.opencodeSession) {
        updateOpencodeSessionId(username, sessionId, sessionState.opencodeSession.id);
      }
    }

    try {
      await connectChromeBrowserMcp(sessionState);
      log.info('Chrome MCP connected to extension session');

      // Analytics: parity with desktop MCP connections in connectorLifecycle.ts.
      // The Chrome bridge is the extension's only MCP, so we always fire this
      // when an extension session boots successfully.
      event.record('mcp.connected', {
        mcp_id: 'chrome-browser',
        mcp_name: 'Chrome Browser',
        source: 'extension',
      }, {
        user_id: extensionSession.userId,
        session_id: sessionId,
      });
    } catch (err: unknown) {
      const msg = errMsg(err);
      log.warn(`Chrome MCP connection failed: ${msg}`);
      event.record('mcp.connect_failed', {
        mcp_id: 'chrome-browser',
        source: 'extension',
        error: msg,
      }, {
        level: 'warn',
        user_id: extensionSession.userId,
        session_id: sessionId,
      });
    }

    startExtensionEventListener(extensionSession, sessionState);

    return extensionSession;
  } catch (err: unknown) {
    log.error(`Failed to create extension session ${sessionId}: ${errMsg(err)}`);
    extensionState.sessions.delete(sessionId);
    extensionState.usedPorts.delete(port);
    if (sessionState.serverProcess) {
      await killSessionServer(sessionState);
    }
    throw err;
  }
}

async function connectChromeBrowserMcp(sessionState: SessionState): Promise<void> {
  if (!sessionState.client) return;

  // Only respawn the bridge if it isn't already alive. Previously this killed
  // a healthy bridge and waited up to 15s for respawn — the single biggest
  // source of cold-start latency on first message.
  const alreadyAlive = await isBridgeAlive();
  if (!alreadyAlive) {
    await killBridgeProcess();
    const bridgeReady = await waitForBridge(BRIDGE_INITIAL_RESPAWN_TIMEOUT_MS, BRIDGE_READY_POLL_INTERVAL_MS);
    if (!bridgeReady) {
      log.warn('Chrome bridge did not come up within 15s - browser tools may not work');
    }
  }

  // Must point at THIS process's own Fastify port — the chromeBridgeProxy's
  // screenshotCache is in-memory per-process, so if OpenCode hits a different
  // backend (e.g. hosted on :3000 when the extension session lives on :47561)
  // the proxy caches base64 in one process and the event listener fails to
  // find it in the other. config.PORT is hardcoded 3000 for the hosted entry,
  // so prefer CRUX_BACKEND_PORT which both entries set at listen time.
  const selfPort = parseInt(process.env.CRUX_BACKEND_PORT || String(PORT), 10);
  const chromeMcpConfig = {
    type: 'remote' as const,
    url: `http://127.0.0.1:${selfPort}/api/chrome-mcp`,
    enabled: true,
    oauth: false,
    timeout: EXTENSION_MCP_TIMEOUT_MS,
    headers: {
      'x-crux-browser-owner': 'extension',
      'x-crux-browser-session-id': sessionState.sessionId,
      'x-internal-secret': INTERNAL_API_SECRET,
    },
  };

  await sessionState.client.mcp.add({
    body: { name: 'chrome-browser', config: chromeMcpConfig as any },
  }).catch(() => {});

  // mcp.connect() on OpenCode's side returns 200 even when the bridge's initialize
  // failed with 500 — the tool registry just ends up empty. But OpenCode also
  // registers tools asynchronously: a tool.ids() call immediately after connect
  // routinely returns zero before the tools/list response is consumed, so a
  // one-shot check was producing a misleading "registration failed" log on
  // sessions that actually had tools available a moment later. Replace the
  // one-shot + single retry with a readiness poll: connect once, then probe
  // tool.ids() every CHROME_TOOLS_POLL_INTERVAL_MS until either the chrome-browser
  // tools appear or we exhaust CHROME_TOOLS_READY_TIMEOUT_MS. The error log is
  // now truthful — it only fires when tools genuinely never registered.
  const CHROME_TOOLS_READY_TIMEOUT_MS = 10000;
  const CHROME_TOOLS_POLL_INTERVAL_MS = 200;

  const listChromeTools = async (): Promise<string[]> => {
    try {
      const result = await sessionState.client!.tool.ids();
      const allTools: string[] = (result.data as string[]) || [];
      return allTools.filter(toolId => toolId.startsWith('mcp_chrome-browser_') || toolId.startsWith('chrome-browser_'));
    } catch {
      return [];
    }
  };

  await sessionState.client.mcp.connect({ path: { name: 'chrome-browser' } });

  const readinessDeadline = Date.now() + CHROME_TOOLS_READY_TIMEOUT_MS;
  let chromeMcpTools = await listChromeTools();
  while (chromeMcpTools.length === 0 && Date.now() < readinessDeadline) {
    await new Promise(resolve => setTimeout(resolve, CHROME_TOOLS_POLL_INTERVAL_MS));
    chromeMcpTools = await listChromeTools();
  }

  if (chromeMcpTools.length === 0) {
    log.error(`Chrome MCP registration failed - no chrome-browser tools visible to OpenCode after ${CHROME_TOOLS_READY_TIMEOUT_MS}ms. Browser tasks will not work this session.`);
    // Deliberately do NOT add to connectedMcpIds — downstream analytics + teardown
    // should treat this session as having no MCP.
    return;
  }

  sessionState.connectedMcpIds.add('chrome-browser');
  log.info(`Chrome MCP registered ${chromeMcpTools.length} tools for session ${sessionState.sessionId}`);

  if (sessionState.opencodeSession) {
    try {
      // This message is the **authoritative** source for tool identifiers in
      // this session. browserPrompt.ts Article IV uses short names like
      // `chrome_screenshot` for readability, but the real tool registry uses
      // MCP-prefixed names (`mcp_chrome-browser_chrome_screenshot`). Gemini
      // especially hallucinates toward the shorter form and we get "Invalid
      // Tool" loops. Spell the rule out, list the exact names, and call out
      // the common denied tools so the model stops retrying them.
      const browserToolListBlock = chromeMcpTools.map(toolId => `- ${toolId}`).join('\n');
      const toolsBlock = `You MUST use these EXACT tool identifiers (copy the full string, do NOT shorten, strip prefixes, or abbreviate):\n${browserToolListBlock}\n\n`;

      const injection =
        `[System] Chrome connected. You now have full Chrome control.\n\n` +
        toolsBlock +
        `DENIED tools (do NOT attempt to call - every attempt returns "Invalid Tool" and wastes a turn):\n` +
        `- \`bash\` - shell commands are blocked in browser mode\n` +
        `- \`screenshot\`, \`take_screenshot\` - use the prefixed Chrome screenshot tool listed above, not these short forms\n` +
        `- \`read_file\`, \`write_file\`, \`edit\` - filesystem access is blocked in browser mode\n\n` +
        `Names printed elsewhere in your instructions may appear unprefixed for readability. The list above is authoritative; use those exact identifiers when calling tools.`;

      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: injection }],
        },
      });
    } catch (err: unknown) {
      log.warn(`Failed to notify extension session about Chrome MCP: ${errMsg(err)}`);
    }
  }
}

// Fire-and-forget warmup. Used by login + new-chat hooks so the OpenCode server,
// provider auth, and Chrome MCP are all ready before the user sends their first
// message. Errors are logged but never propagate — the chat handler will hit
// the same code path on first message and surface any real failure there.
export const warmExtensionSession = (
  sessionId: string,
  projectId: string,
  provider: string,
  model: string,
  username: string,
  userId: string | null,
): void => {
  getOrCreateExtensionSession(sessionId, projectId, provider, model, username, userId)
    .then(() => log.info(`Warmup complete for ${sessionId}`))
    .catch((err: unknown) => log.warn(`Warmup failed for ${sessionId}: ${errMsg(err)}`));
};

// Kicks off warmup for the user's most-recent extension session after login.
// Skips if the user has no stored API keys (OpenCode would be useless) or no
// prior sessions (the new-chat flow will warm on demand).
export const warmMostRecentSessionForUser = async (
  username: string,
  userId: string | null,
): Promise<void> => {
  try {
    const keys = getAllProviderKeys(username);
    if (keys.length === 0) {
      log.debug('No API keys for user - skipping login warmup');
      return;
    }
    const { sessions } = listSessionsPaginated(username, 1);
    if (sessions.length === 0) {
      log.debug('No prior extension sessions - skipping login warmup');
      return;
    }
    const session = sessions[0];
    const provider = session.provider || keys[0].id;
    const model = session.model || getDefaultModelForProvider(provider) || '';
    const projectId = session.projectId || 'default';
    log.info(`Login warmup: kicking off for most-recent session ${session.id}`);
    warmExtensionSession(session.id, projectId, provider, model, username, userId);
  } catch (err: unknown) {
    log.warn(`Login warmup failed to initiate: ${errMsg(err)}`);
  }
};

export const getExtensionSession = (sessionId: string, username?: string): ExtensionSession | undefined => {
  if (username) return getSessionForUser(sessionId, username);
  return extensionState.sessions.get(sessionId);
};

export const destroyAllExtensionSessions = async (): Promise<void> => {
  const sessionIds = Array.from(extensionState.sessions.keys());
  if (sessionIds.length === 0) return;
  log.info(`Destroying ${sessionIds.length} existing extension session(s)`);
  for (const sessionId of sessionIds) {
    await destroyExtensionSession(sessionId);
  }
  currentSessionByUser.clear();
  previousSessionByUser.clear();
};

export const destroyExtensionSession = async (sessionId: string): Promise<void> => {
  const extensionSession = extensionState.sessions.get(sessionId);
  if (!extensionSession) return;

  log.info(`Destroying extension session: ${sessionId}`);

  // Analytics: mirror desktop disconnects. Only fire if Chrome MCP was actually
  // connected for this session — avoids noise from sessions that never finished
  // booting.
  if (extensionSession.opencodeState?.connectedMcpIds.has('chrome-browser')) {
    event.record('mcp.disconnected', {
      mcp_id: 'chrome-browser',
      source: 'extension',
    }, {
      user_id: extensionSession.userId,
      session_id: sessionId,
    });
  }

  // Flag shutdown BEFORE any teardown so concurrent callers (firePrompt retries,
  // the 'close' handler) can short-circuit instead of logging crashes.
  if (extensionSession.opencodeState) {
    extensionSession.opencodeState.isShuttingDown = true;
  }

  // If a chat turn is in flight, ask opencode to abort before we kill the server.
  // Without this, the in-flight fetch in extensionChat.firePrompt dies mid-request
  // and surfaces as "TypeError: fetch failed" — a spurious error for an action
  // that was actually an intentional shutdown.
  const sessionState = extensionSession.opencodeState;
  if (sessionState?.client && sessionState.opencodeSession && extensionSession.activeRequestId) {
    try {
      await sessionState.client.session.abort({ path: { id: sessionState.opencodeSession.id } });
    } catch { /* abort is best-effort on teardown */ }
    await new Promise((resolve) => setTimeout(resolve, DESTROY_IN_FLIGHT_ABORT_GRACE_MS));
  }

  if (extensionSession.opencodeState?.eventAbortController) {
    extensionSession.opencodeState.eventAbortController.abort();
  }

  if (extensionSession.opencodeState) {
    await killSessionServer(extensionSession.opencodeState);
    extensionState.usedPorts.delete(extensionSession.opencodeState.port);
  }

  for (const client of extensionSession.sseClients) {
    try { client.end(); } catch {}
  }
  extensionSession.sseClients.clear();

  extensionState.sessions.delete(sessionId);

  const sessionOwner = extensionSession.username;
  if (sessionOwner) {
    if (currentSessionByUser.get(sessionOwner) === sessionId) currentSessionByUser.delete(sessionOwner);
    if (previousSessionByUser.get(sessionOwner) === sessionId) previousSessionByUser.delete(sessionOwner);
  }
};

export const getAgentSession = getExtensionSession;
export const getOrCreateAgentSession = getOrCreateExtensionSession;
export const destroyAgentSession = destroyExtensionSession;
export const destroyAllAgentSessions = destroyAllExtensionSessions;
