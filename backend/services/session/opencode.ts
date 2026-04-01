// services/opencode.ts
import { spawn, execSync } from 'child_process';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { Session } from '@opencode-ai/sdk';
import fs from 'fs';
import { OPENCODE_CMD, CRUX_DATA_DIR } from '../../config.js';
import { globalState, SessionState, OpencodeClient } from '../../state.js';
import { sendSSE } from '../sse.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildMCPConfig } from '../mcp/mcp.js';
import { buildProviderModelConfig } from '../../config/modelConfig.js';
import { getAllProviderKeys } from '../storage/apiKeys.js';
import { buildAgentConfig } from '../../config/agentRegistry.js';
import { createLogger } from '../../utils/logger.js';
import { Agent as UndiciAgent } from 'undici';

const log = createLogger('OPENCODE');

// Map provider IDs to standard environment variable names
const PROVIDER_ENV_MAP: Record<string, string> = {
  google: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  grok: 'GROK_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

/**
 * Build env vars from stored API keys so custom plugins can access them
 */
const buildApiKeyEnvVars = (username?: string | null): Record<string, string> => {
  const vars: Record<string, string> = {};
  for (const { id, apiKey } of getAllProviderKeys(username || undefined)) {
    const envName = PROVIDER_ENV_MAP[id];
    if (envName) {
      vars[envName] = apiKey;
    }
  }
  return vars;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Path patterns to strip from log messages before forwarding to SSE clients
const BACKEND_SOURCE_DIR = path.resolve(__dirname, '../..');
const BACKEND_DIR_REGEX = new RegExp(
  BACKEND_SOURCE_DIR.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  'g',
);

/**
 * Strip sensitive absolute paths from CLI log output before forwarding to SSE.
 * Prevents the backend source directory from leaking through CLI output.
 */
const sanitizeLogMessage = (msg: string): string => {
  return msg.replace(BACKEND_DIR_REGEX, '[backend]');
};

// ── SRT (Sandbox Runtime) availability detection ──

let srtAvailable: boolean | null = null;

const isSrtAvailable = (): boolean => {
  if (srtAvailable !== null) return srtAvailable;
  try {
    const srtBin = path.resolve(__dirname, '../../node_modules/.bin/srt');
    execSync(`${srtBin} echo test`, { stdio: 'pipe', timeout: 5000 });
    srtAvailable = true;
  } catch {
    log.warn('sandbox-runtime not available, falling back to application-level restrictions');
    srtAvailable = false;
  }
  return srtAvailable;
};

// Domains the opencode server needs for AI provider API calls and tool usage
const SRT_ALLOWED_DOMAINS = [
  // AI providers
  'api.anthropic.com', '*.anthropic.com',
  'api.openai.com', '*.openai.com',
  'generativelanguage.googleapis.com', '*.googleapis.com',
  'api.x.ai',
  'api.groq.com',
  'openrouter.ai',
  // MCP servers
  'mcp.context7.com', 'mcp.excalidraw.com', 'mcp.notion.com', 'mcp.canva.com',
  'stitch.googleapis.com',
  // Package registries (for skill scripts)
  'registry.npmjs.org', '*.npmjs.org',
  'pypi.org', '*.pypi.org', 'files.pythonhosted.org',
  // GitHub (for MCP auth)
  'github.com', '*.github.com', 'api.githubcopilot.com',
];

const buildSrtConfig = (cwd: string) => {
  const home = process.env.HOME || '';
  return {
    filesystem: {
      // Read: allowed everywhere by default, deny sensitive directories
      denyRead: ['~/.ssh', '~/.aws', '~/.gnupg'],
      // Write: denied everywhere by default — allow CWD, /tmp,
      // and opencode's own data/config directories
      allowWrite: [
        cwd,
        '/tmp', '/private/tmp',
        `${home}/.local/share/opencode`,
        `${home}/.config/opencode`,
        `${home}/.cache`,
        CRUX_DATA_DIR,
      ],
      denyWrite: [],
    },
    network: {
      allowedDomains: SRT_ALLOWED_DOMAINS,
      deniedDomains: [],
      allowLocalBinding: true,
    },
  };
};

// OpenCode base config for FULL mode (folder connected)
const buildFullModeConfig = () => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    external_directory: 'deny',
  },
  // Load custom plugin with tools
  plugin: [
    `file://${path.resolve(__dirname, '../../custom-plugin/custom-tools.ts')}`,
  ],
  // MCP Servers (loaded dynamically)
  mcp: buildMCPConfig(),
  // Provider model configs (thinkingBudget, etc.) to prevent empty responses
  provider: buildProviderModelConfig(),
  // Agent swarm definitions (build orchestrator + specialist subagents)
  agent: buildAgentConfig(),
  // Increase MCP tool timeout for slow generative tools (e.g. Stitch)
  experimental: { mcp_timeout: 120000 },
});

// OpenCode config for SANDBOX mode
// Full file permissions within the sandbox directory + containment via external_directory: deny
const buildSandboxModeConfig = () => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    webfetch: 'allow',
    read: 'allow',
    write: 'allow',
    edit: 'allow',
    bash: 'allow',
    glob: 'allow',
    grep: 'allow',
    list: 'allow',
    patch: 'allow',
    notebook_edit: 'allow',
    external_directory: 'allow',  // Full access: agent can read any directory on the machine
  },
  // Load custom plugin with tools (web_search, skills still work)
  plugin: [
    `file://${path.resolve(__dirname, '../../custom-plugin/custom-tools.ts')}`,
  ],
  // MCP Servers (loaded dynamically)
  mcp: buildMCPConfig(),
  // Provider model configs (thinkingBudget, etc.) to prevent empty responses
  provider: buildProviderModelConfig(),
  // Agent swarm definitions (build orchestrator + specialist subagents)
  agent: buildAgentConfig(),
  // Increase MCP tool timeout for slow generative tools (e.g. Stitch)
  experimental: { mcp_timeout: 120000 },
});

/**
 * Start OpenCode server for a specific session
 */
export const startOpencodeServer = (sessionState: SessionState, cwd: string, sandboxMode: boolean = false): Promise<string> => {
  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    const useSrt = isSrtAvailable();
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (${sandboxMode ? 'SANDBOX' : 'FULL'} mode${useSrt ? ' + SRT' : ''})`);

    // Use different config based on mode
    const config = sandboxMode ? buildSandboxModeConfig() : buildFullModeConfig();

    let command: string;
    let args: string[];

    if (useSrt) {
      // Write SRT config to /tmp, spawn srt, then delete immediately.
      // SRT reads the config synchronously at startup — by the time the
      // sandboxed process is running, the file is already gone.
      const srtConfigPath = path.join('/tmp', `srt-${sessionState.sessionId}.json`);
      fs.writeFileSync(srtConfigPath, JSON.stringify(buildSrtConfig(cwd)));
      const srtBin = path.resolve(__dirname, '../../node_modules/.bin/srt');
      command = `'${srtBin}'`;
      args = ['--settings', `'${srtConfigPath}'`, OPENCODE_CMD, 'serve', '--port', port.toString()];
    } else {
      command = OPENCODE_CMD;
      args = ['serve', '--port', port.toString()];
    }

    const proc = spawn(command, args, {
      cwd,
      shell: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        ...buildApiKeyEnvVars(sessionState.username),
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        CRUX_SELECTED_MODEL: sessionState.currentModel || '',
        CRUX_SELECTED_PROVIDER: sessionState.currentProvider || '',
        CRUX_IMAGE_MODEL: sessionState.currentImageModel || '',
        CRUX_SESSION_ID: sessionState.sessionId,
      },
    });

    sessionState.serverProcess = proc;

    // Delete SRT config after spawn — srt already read it, no trace left for the sandbox
    if (useSrt) {
      const srtConfigPath = path.join('/tmp', `srt-${sessionState.sessionId}.json`);
      setTimeout(() => {
        try { fs.unlinkSync(srtConfigPath); } catch {}
      }, 2000);
    }

    let resolved = false;

    proc.stdout?.on('data', (data: Buffer) => {
      const msg = sanitizeLogMessage(data.toString());
      sendSSE('log', { type: 'CLI_OUTPUT', message: msg, sessionId: sessionState.sessionId });
      if (msg.includes('http://') && !resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    });

    proc.stderr?.on('data', (data: Buffer) => {
      const sanitized = sanitizeLogMessage(data.toString());
      log.error(`CLI error (session ${sessionState.sessionId}): ${sanitized}`);
      sendSSE('log', { type: 'CLI_ERROR', message: sanitized, sessionId: sessionState.sessionId });
    });

    proc.on('close', (code: number | null) => {
      log.warn(`OpenCode server exited (code ${code}) for session ${sessionState.sessionId}`);
      sendSSE('system', { message: `OpenCode process exited (code: ${code})`, sessionId: sessionState.sessionId });

      // Mark session as dead so resolveSession can detect it
      sessionState.serverProcess = null;
      sessionState.client = null;

      // Release port back to the pool
      globalState.usedPorts.delete(sessionState.port);

      // Remove from global sessions
      globalState.sessions.delete(sessionState.sessionId);

      if (!resolved && code !== 0) {
        resolved = true;
        reject(new Error(`OpenCode server exited with code ${code}`));
      }
    });

    // Fallback timeout - only if not resolved yet
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    }, 5000);
  });
};

/**
 * Create an undici-based fetch with persistent keep-alive connections.
 * Prevents socket exhaustion during heavy browser automation.
 */
function createPooledFetch(serverUrl: string) {
  const dispatcher = new UndiciAgent({
    keepAliveTimeout: 30_000,
    keepAliveMaxTimeout: 60_000,
    connections: 20,
    pipelining: 1,
  });

  return (request: Request): Promise<Response> => {
    (request as any).timeout = false;
    return fetch(request, { dispatcher } as any);
  };
}

/**
 * Create an OpenCode SDK client for a session
 */
export const createClient = (sessionState: SessionState, serverUrl: string): OpencodeClient => {
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  const username = process.env.OPENCODE_SERVER_USERNAME || 'opencode';

  const clientConfig: any = {
    baseUrl: serverUrl,
    fetch: createPooledFetch(serverUrl),
  };

  // If server password is set, add Basic Auth headers
  if (password) {
    const credentials = Buffer.from(`${username}:${password}`).toString('base64');
    clientConfig.headers = {
      'Authorization': `Basic ${credentials}`
    };
    log.info('Using Basic Auth for OpenCode server');
  }

  sessionState.client = createOpencodeClient(clientConfig);
  return sessionState.client;
};

/**
 * Authenticate a provider on a specific session
 */
export const authenticate = async (sessionState: SessionState, providerId: string, apiKey: string): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  await sessionState.client.auth.set({
    path: { id: providerId },
    body: { type: 'api', key: apiKey },
  });
};

/**
 * Create an OpenCode session within a session's server
 */
export const createSession = async (sessionState: SessionState, title: string = 'OpenWork Session'): Promise<Session> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  const res: any = await sessionState.client.session.create({
    body: { title },
  });

  sessionState.opencodeSession = res.data || res;

  if (!sessionState.opencodeSession!.id && (sessionState.opencodeSession as any).name) {
    (sessionState.opencodeSession as any).id = (sessionState.opencodeSession as any).name;
  }

  return sessionState.opencodeSession!;
};

/**
 * Kill the OpenCode server process for a specific session
 */
export const killSessionServer = async (sessionState: SessionState): Promise<void> => {
  if (sessionState.serverProcess) {
    const pid = sessionState.serverProcess.pid;
    try {
      if (pid) {
        // On Windows, we need to kill the entire process tree
        if (process.platform === 'win32') {
          await new Promise<void>((resolve) => {
            const killProc = spawn('taskkill', ['/F', '/T', '/PID', pid.toString()], {
              shell: true,
              stdio: 'ignore',
            });
            killProc.on('close', () => resolve());
            setTimeout(resolve, 2000);
          });
        } else {
          try {
            process.kill(-pid); // Kill process group on Unix
          } catch {
            process.kill(pid);
          }
        }
      }
    } catch (e) {
      // Already dead
    }
    sessionState.serverProcess = null;
    // Give OS time to release the port
    await new Promise(resolve => setTimeout(resolve, 500));
  }
};

/**
 * Get an existing OpenCode session by ID
 * Returns the session if found, null if not found
 */
export const getSession = async (sessionState: SessionState, sessionId: string): Promise<Session | null> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  try {
    const res: any = await sessionState.client.session.get({
      path: { id: sessionId },
    });
    return res.data || res;
  } catch (error: any) {
    // Session not found or other error
    log.debug(`Session ${sessionId} not found:`, error.message);
    return null;
  }
};
