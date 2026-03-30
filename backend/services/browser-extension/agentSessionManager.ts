// services/browser-extension/agentSessionManager.ts
// Manages dedicated OpenCode instances for the browser extension
// TWO-SESSION PRIVILEGE: at most 2 OpenCode servers alive at once
// - current (active) session
// - previous session (kept alive for fast resume, killed when a 3rd appears)

import net from 'net';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import { createSessionState, type SessionState } from '../../state.js';
import { agentState, type AgentSession } from './agentState.js';
import { AGENT_OPENCODE_BASE_PORT, MAX_AGENT_SESSIONS, CRUX_DATA_DIR, PORT, OPENCODE_CMD } from '../../config.js';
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
import { startAgentEventListener } from './agentEventListener.js';
import {
  getSession as getDbSession,
  updateOpencodeSessionId,
  getMessagesPaginated,
} from './extensionDb.js';
import axios from 'axios';
import { CHROME_BRIDGE_PORT } from '../../config.js';
import { killBridgeProcess, waitForBridge } from '../mcp/chromeBridge.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-MGR');

// Track which session is current vs previous
let currentSessionId: string | null = null;
let previousSessionId: string | null = null;

// Browser-only OpenCode config
const buildBrowserConfig = () => ({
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
  plugin: [
    `file://${path.resolve(__dirname, '../../custom-plugin/browser-tools.ts')}`,
  ],
  mcp: {},
  provider: buildProviderModelConfig(),
  agent: {},
  experimental: { mcp_timeout: 120000 },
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
    if (agentState.usedPorts.has(port)) continue;
    if (await isPortAvailable(port)) {
      agentState.usedPorts.add(port);
      return port;
    }
  }
  throw new Error('No available ports for browser extension agent session');
};

const getAgentWorkDir = (): string => {
  const dir = path.join(CRUX_DATA_DIR, 'browser-agent');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const startBrowserOpencodeServer = (
  sessionState: SessionState,
  cwd: string,
  config: Record<string, any>,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (BROWSER mode)`);

    const apiKeyVars: Record<string, string> = {};
    const PROVIDER_ENV_MAP: Record<string, string> = {
      google: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY',
      deepseek: 'DEEPSEEK_API_KEY', grok: 'GROK_API_KEY', qwen: 'QWEN_API_KEY',
      moonshot: 'MOONSHOT_API_KEY', minimax: 'MINIMAX_API_KEY',
    };
    for (const { id, apiKey } of getAllProviderKeys(sessionState.username || undefined)) {
      const envName = PROVIDER_ENV_MAP[id];
      if (envName) apiKeyVars[envName] = apiKey;
    }

    const proc = spawn(OPENCODE_CMD, ['serve', '--port', port.toString()], {
      cwd,
      shell: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        ...apiKeyVars,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        CRUX_SELECTED_MODEL: sessionState.currentModel || '',
        CRUX_SELECTED_PROVIDER: sessionState.currentProvider || '',
      },
    });

    sessionState.serverProcess = proc;
    let resolved = false;

    proc.stdout?.on('data', (data: Buffer) => {
      const msg = data.toString();
      if (msg.includes('http://') && !resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    });

    proc.stderr?.on('data', (data: Buffer) => {
      log.error(`Agent CLI error: ${data.toString().substring(0, 200)}`);
    });

    proc.on('close', (code: number | null) => {
      log.warn(`Agent OpenCode exited (code ${code}) for session ${sessionState.sessionId}`);
      sessionState.serverProcess = null;
      sessionState.client = null;
      agentState.usedPorts.delete(sessionState.port);

      if (!resolved && code !== 0) {
        resolved = true;
        reject(new Error(`Agent OpenCode exited with code ${code}`));
      }
    });

    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    }, 10000);
  });
};

/**
 * Two-session privilege: when a new session becomes active,
 * the current becomes previous, and the old previous gets destroyed.
 */
async function rotateSession(newSessionId: string): Promise<void> {
  // If the new session is already current or previous, no rotation needed
  if (newSessionId === currentSessionId) return;
  if (newSessionId === previousSessionId) {
    // Swap: previous becomes current, old current becomes previous
    const oldCurrent = currentSessionId;
    currentSessionId = newSessionId;
    previousSessionId = oldCurrent;
    return;
  }

  // Destroy the old previous session (if any)
  if (previousSessionId && previousSessionId !== currentSessionId) {
    log.info(`Destroying previous session: ${previousSessionId}`);
    await destroyAgentSession(previousSessionId);
  }

  // Current becomes previous, new becomes current
  previousSessionId = currentSessionId;
  currentSessionId = newSessionId;
}

/**
 * Get or create an agent session.
 * Supports resumption via stored OpenCode session ID from DB.
 */
export const getOrCreateAgentSession = async (
  sessionId: string,
  projectId: string,
  provider: string,
  model: string,
  username?: string,
): Promise<AgentSession> => {
  // Return existing session if alive
  const existing = agentState.sessions.get(sessionId);
  if (existing?.opencodeState?.client && existing.opencodeState.serverProcess) {
    // Re-authenticate if provider changed
    if (existing.provider !== provider || existing.model !== model) {
      existing.provider = provider;
      existing.model = model;
      const key = getProviderKey(provider, username);
      if (key && existing.opencodeState.client) {
        try {
          await authenticate(existing.opencodeState, provider, key);
        } catch (err) {
          log.warn(`Re-auth failed for ${provider}:`, (err as Error).message);
        }
      }
    }
    await rotateSession(sessionId);
    return existing;
  }

  // Two-session rotation
  await rotateSession(sessionId);

  log.info(`Creating agent session: ${sessionId} (${provider}/${model})`);

  // Preserve SSE clients from placeholder session (registered before /act call)
  const oldPlaceholder = agentState.sessions.get(sessionId);
  const existingSseClients = oldPlaceholder?.sseClients || new Set();

  const port = await allocatePort();
  const sessionState = createSessionState(sessionId, port, false, null, null);
  sessionState.username = username || null;
  sessionState.currentModel = model;
  sessionState.currentProvider = provider;

  const agentSession: AgentSession = {
    id: sessionId,
    projectId,
    name: 'Browser Session',
    title: null,
    engineName: provider,
    provider,
    model,
    username: username || '',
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

  agentState.sessions.set(sessionId, agentSession);

  try {
    const cwd = getAgentWorkDir();
    const browserConfig = buildBrowserConfig();
    const serverUrl = await startBrowserOpencodeServer(sessionState, cwd, browserConfig);
    log.info(`Agent OpenCode server started on ${serverUrl}`);

    createClient(sessionState, serverUrl);

    // Authenticate all stored provider keys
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

    // Try to RESUME an existing OpenCode session from DB
    let resumed = false;
    if (username) {
      const dbSession = getDbSession(username, sessionId);
      if (dbSession?.opencodeSessionId) {
        try {
          const existingOpcSession = await getOpencodeSession(sessionState, dbSession.opencodeSessionId!);
          if (existingOpcSession) {
            sessionState.opencodeSession = existingOpcSession;
            agentSession.title = dbSession.title;
            resumed = true;
            log.info(`Resumed OpenCode session ${dbSession.opencodeSessionId} for ${sessionId}`);
          }
        } catch {
          log.info(`Could not resume OpenCode session, creating fresh`);
        }
      }
    }

    // If not resumed, create fresh OpenCode session
    if (!resumed) {
      await createOpencodeSession(sessionState, 'Browser Agent Session');

      // Inject browser system prompt
      if (sessionState.opencodeSession) {
        const prompt = generateBrowserSystemPrompt(model, provider);
        await sessionState.client!.session.prompt({
          path: { id: sessionState.opencodeSession.id },
          body: { noReply: true, parts: [{ type: 'text', text: prompt }] },
        });
        log.info('Browser system prompt injected');

        // If resuming from DB with messages but no OpenCode session, inject history as context
        if (username) {
          const { messages } = getMessagesPaginated(username, sessionId, 50);
          if (messages.length > 0) {
            const historyText = messages
              .map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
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

      // Store the new OpenCode session ID in DB
      if (username && sessionState.opencodeSession) {
        updateOpencodeSessionId(username, sessionId, sessionState.opencodeSession.id);
      }
    }

    // Auto-connect Chrome MCP
    try {
      await connectChromeMcp(sessionState);
      log.info('Chrome MCP connected to agent session');
    } catch (err) {
      log.warn('Chrome MCP connection failed:', (err as Error).message);
    }

    // Start event listener
    startAgentEventListener(agentSession, sessionState);

    return agentSession;
  } catch (err) {
    log.error(`Failed to create agent session ${sessionId}:`, err);
    agentState.sessions.delete(sessionId);
    agentState.usedPorts.delete(port);
    if (sessionState.serverProcess) {
      await killSessionServer(sessionState);
    }
    throw err;
  }
};

async function connectChromeMcp(sessionState: SessionState): Promise<void> {
  if (!sessionState.client) return;

  // Kill existing bridge so we get a fresh MCP transport.
  // The bridge singleton only supports one connection at a time —
  // Chrome will respawn it automatically via native messaging.
  await killBridgeProcess();
  const bridgeReady = await waitForBridge(15000, 500);
  if (!bridgeReady) {
    log.warn('Chrome bridge did not respawn within 15s — browser tools may not work');
  }

  // Pre-warm: initialize + tools/list through the PROXY to populate its cache.
  // The ~20s SSE buffering delay happens here during setup, not during user's first message.
  const proxyUrl = `http://127.0.0.1:${PORT}/api/chrome-mcp`;
  try {
    log.info('Pre-warming Chrome MCP tools/list via proxy...');
    const initRes = await axios.post(proxyUrl, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'crux-prewarm', version: '1.0' } },
    }, {
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
      timeout: 10000, responseType: 'text', validateStatus: () => true,
    });
    const warmSessionId = initRes.headers['mcp-session-id'] as string || '';
    if (warmSessionId) {
      await axios.post(proxyUrl, {
        jsonrpc: '2.0', id: 2, method: 'tools/list', params: {},
      }, {
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'mcp-session-id': warmSessionId },
        timeout: 25000, responseType: 'text', validateStatus: () => true,
      });
      log.info('Pre-warm complete — proxy cache populated');
    }
  } catch (err: any) {
    log.debug(`Pre-warm failed (non-critical): ${err?.message}`);
  }

  // Kill the pre-warm session so the bridge is clean for OpenCode
  await killBridgeProcess();
  await waitForBridge(10000, 500);

  const chromeMcpConfig = {
    type: 'remote' as const,
    url: `http://127.0.0.1:${PORT}/api/chrome-mcp`,
    enabled: true,
    oauth: false,
    timeout: 30000,
  };

  await sessionState.client.mcp.add({
    body: { name: 'chrome-browser', config: chromeMcpConfig as any },
  }).catch(() => {});

  await sessionState.client.mcp.connect({ path: { name: 'chrome-browser' } });
  sessionState.connectedMcpIds.add('chrome-browser');

  if (sessionState.opencodeSession) {
    try {
      let toolList = '';
      try {
        const result = await sessionState.client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter(t => t.startsWith('mcp_chrome-browser_') || t.startsWith('chrome-browser_'));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable browser tools:\n${mcpTools.map(t => `- ${t}`).join('\n')}`;
        }
      } catch {}

      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: {
          noReply: true,
          parts: [{
            type: 'text',
            text: `[System] Chrome Browser MCP connected. You now have full browser control.${toolList}\nUse these tools to help the user with browser tasks.`,
          }],
        },
      });
    } catch (err) {
      log.warn('Failed to notify agent of Chrome MCP:', (err as Error)?.message);
    }
  }
}

export const getAgentSession = (sessionId: string): AgentSession | undefined => {
  return agentState.sessions.get(sessionId);
};

export const destroyAllAgentSessions = async (): Promise<void> => {
  const sessionIds = Array.from(agentState.sessions.keys());
  if (sessionIds.length === 0) return;
  log.info(`Destroying ${sessionIds.length} existing agent session(s)`);
  for (const id of sessionIds) {
    await destroyAgentSession(id);
  }
  currentSessionId = null;
  previousSessionId = null;
};

export const destroyAgentSession = async (sessionId: string): Promise<void> => {
  const session = agentState.sessions.get(sessionId);
  if (!session) return;

  log.info(`Destroying agent session: ${sessionId}`);

  if (session.opencodeState?.eventAbortController) {
    session.opencodeState.eventAbortController.abort();
  }

  if (session.opencodeState) {
    await killSessionServer(session.opencodeState);
    agentState.usedPorts.delete(session.opencodeState.port);
  }

  for (const client of session.sseClients) {
    try { client.end(); } catch {}
  }
  session.sseClients.clear();

  agentState.sessions.delete(sessionId);

  if (currentSessionId === sessionId) currentSessionId = null;
  if (previousSessionId === sessionId) previousSessionId = null;
};
