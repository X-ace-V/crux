// services/browser-extension/agentSessionManager.ts
// Manages dedicated OpenCode instances for the browser extension

import net from 'net';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { createSessionState, type SessionState } from '../../state.js';
import { agentState, type AgentSession } from './agentState.js';
import { AGENT_OPENCODE_BASE_PORT, MAX_AGENT_SESSIONS, CRUX_DATA_DIR, PORT, OPENCODE_CMD } from '../../config.js';
import {
  createClient,
  authenticate,
  createSession as createOpencodeSession,
  killSessionServer,
} from '../session/opencode.js';
import { getAllProviderKeys, getProviderKey } from '../storage/apiKeys.js';
import { buildProviderModelConfig } from '../../config/modelConfig.js';
import { generateBrowserSystemPrompt } from './browserPrompt.js';
import { startAgentEventListener } from './agentEventListener.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-MGR');

// Browser-only OpenCode config — no file ops, no bash, no plugins, no swarm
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
  plugin: [],
  mcp: {},
  provider: buildProviderModelConfig(),
  agent: {},
  experimental: { mcp_timeout: 120000 },
});

/**
 * Check if a port is available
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
 * Allocate a port from the agent port range
 */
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

/**
 * Get a working directory for the agent session
 */
const getAgentWorkDir = (): string => {
  const dir = path.join(CRUX_DATA_DIR, 'browser-agent');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

/**
 * Spawn an OpenCode server with browser-only config.
 * This bypasses the shared startOpencodeServer() which always uses FULL/SANDBOX config.
 */
const startBrowserOpencodeServer = (
  sessionState: SessionState,
  cwd: string,
  config: Record<string, any>,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (BROWSER mode)`);

    // Build API key env vars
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

    // Fallback timeout
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    }, 10000);
  });
};

/**
 * Get or create an agent session for the browser extension.
 * Spawns a dedicated OpenCode instance with browser-only config.
 */
export const getOrCreateAgentSession = async (
  sessionId: string,
  projectId: string,
  provider: string,
  model: string,
  username?: string,
): Promise<AgentSession> => {
  // Return existing session if it's alive AND same session ID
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
    return existing;
  }

  // SINGLE SESSION POLICY: destroy ALL existing agent sessions before creating a new one.
  // The browser extension only runs one OpenCode instance at a time.
  await destroyAllAgentSessions();

  log.info(`Creating agent session: ${sessionId} (${provider}/${model})`);

  // Allocate port
  const port = await allocatePort();

  // Create SessionState (reuse existing type)
  const sessionState = createSessionState(sessionId, port, false, null, null);
  sessionState.username = username || null;
  sessionState.currentModel = model;
  sessionState.currentProvider = provider;

  // Create the agent session object
  const agentSession: AgentSession = {
    id: sessionId,
    projectId,
    name: 'Browser Session',
    engineName: provider,
    provider,
    model,
    opencodeState: sessionState,
    messages: [],
    sseClients: new Set(),
    activeRequestId: null,
    streamBuffer: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  agentState.sessions.set(sessionId, agentSession);

  try {
    // Spawn OpenCode with browser-only config (bypass startOpencodeServer which uses FULL config)
    const cwd = getAgentWorkDir();
    const browserConfig = buildBrowserConfig();

    const serverUrl = await startBrowserOpencodeServer(sessionState, cwd, browserConfig);
    log.info(`Agent OpenCode server started on ${serverUrl}`);

    // Create SDK client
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

    // Create OpenCode session
    await createOpencodeSession(sessionState, 'Browser Agent Session');

    // Inject browser system prompt
    if (sessionState.opencodeSession) {
      const prompt = generateBrowserSystemPrompt(model, provider);
      await sessionState.client!.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: prompt }] },
      });
      log.info('Browser system prompt injected');
    }

    // Auto-connect Chrome MCP
    try {
      await connectChromeMcp(sessionState);
      log.info('Chrome MCP connected to agent session');
    } catch (err) {
      log.warn('Chrome MCP connection failed (bridge may not be running):', (err as Error).message);
      // Non-fatal — tools won't be available but chat still works
    }

    // Start event listener (translates SDK events → extension SSE)
    startAgentEventListener(agentSession, sessionState);

    return agentSession;
  } catch (err) {
    // Cleanup on failure
    log.error(`Failed to create agent session ${sessionId}:`, err);
    agentState.sessions.delete(sessionId);
    agentState.usedPorts.delete(port);
    if (sessionState.serverProcess) {
      await killSessionServer(sessionState);
    }
    throw err;
  }
};

/**
 * Connect Chrome MCP to an agent session
 */
async function connectChromeMcp(sessionState: SessionState): Promise<void> {
  if (!sessionState.client) return;

  const chromeMcpConfig = {
    type: 'remote' as const,
    url: `http://127.0.0.1:${PORT}/api/chrome-mcp`,
    enabled: true,
    oauth: false,
    timeout: 30000,
  };

  // Register Chrome MCP
  await sessionState.client.mcp.add({
    body: { name: 'chrome-browser', config: chromeMcpConfig as any },
  }).catch(() => {});

  // Connect it
  await sessionState.client.mcp.connect({ path: { name: 'chrome-browser' } });

  sessionState.connectedMcpIds.add('chrome-browser');

  // Notify agent about available tools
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
      } catch { /* tool.ids() is experimental */ }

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

/**
 * Get an existing agent session
 */
export const getAgentSession = (sessionId: string): AgentSession | undefined => {
  return agentState.sessions.get(sessionId);
};

/**
 * Destroy ALL agent sessions — enforces single-session policy.
 * Called before creating a new session to ensure only one OpenCode instance runs at a time.
 */
export const destroyAllAgentSessions = async (): Promise<void> => {
  const sessionIds = Array.from(agentState.sessions.keys());
  if (sessionIds.length === 0) return;

  log.info(`Destroying ${sessionIds.length} existing agent session(s) (single-session policy)`);
  for (const id of sessionIds) {
    await destroyAgentSession(id);
  }
};

/**
 * Destroy an agent session — kill OpenCode process, release port, cleanup state
 */
export const destroyAgentSession = async (sessionId: string): Promise<void> => {
  const session = agentState.sessions.get(sessionId);
  if (!session) return;

  log.info(`Destroying agent session: ${sessionId}`);

  // Abort event listener
  if (session.opencodeState?.eventAbortController) {
    session.opencodeState.eventAbortController.abort();
  }

  // Kill OpenCode process
  if (session.opencodeState) {
    await killSessionServer(session.opencodeState);
    agentState.usedPorts.delete(session.opencodeState.port);
  }

  // Close SSE connections
  for (const client of session.sseClients) {
    try { client.end(); } catch {}
  }
  session.sseClients.clear();

  // Remove from state
  agentState.sessions.delete(sessionId);
};
