// services/session/opencode.ts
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
import { PROJECT_ROOT, isDev } from '../../config/env.js';
import { Agent as UndiciAgent } from 'undici';

const log = createLogger('OPENCODE');

const PROVIDER_ENV_MAP: Record<string, string> = {
  google: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  grok: 'GROK_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  tavily: 'TAVILY_API_KEY',
};

const OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS = 120000;
const SRT_CHECK_TIMEOUT_MS = 5000;
const SRT_CONFIG_DELETE_DELAY_MS = 2000;
const SERVER_READY_TIMEOUT_MS = 5000;
const SERVER_SHUTDOWN_DELAY_MS = 500;
const KEEP_ALIVE_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_MAX_TIMEOUT_MS = 60_000;
const UNIDICI_CONNECTION_COUNT = 20;
const UNIDICI_PIPELINING = 1;
const WINDOWS_KILL_TIMEOUT_MS = 2000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const CUSTOM_PLUGIN_URL = `file://${path.resolve(PROJECT_ROOT, 'custom-plugin/custom-tools.ts')}`;
const SRT_BINARY_PATH = path.resolve(PROJECT_ROOT, 'node_modules/.bin/srt');
const BACKEND_SOURCE_DIRECTORY = PROJECT_ROOT;
const BACKEND_SOURCE_DIRECTORY_PATTERN = new RegExp(
  BACKEND_SOURCE_DIRECTORY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  'g',
);

// ── Helpers ──

const buildApiKeyEnvVars = (username?: string | null): Record<string, string> => {
  const storedKeys = getAllProviderKeys(username || undefined);

  // No per-user keys at all — let process.env values pass through as fallback
  if (storedKeys.length === 0) return {};

  // User has per-user keys — explicitly set ALL provider vars.
  // Absent keys get empty string to prevent stale process.env values from leaking
  // (e.g. user deletes Tavily key but backend .env still has TAVILY_API_KEY).
  const keyMap = new Map(storedKeys.map(provider => [provider.id, provider.apiKey]));
  const apiKeyEnvVars: Record<string, string> = {};

  for (const [providerId, envName] of Object.entries(PROVIDER_ENV_MAP)) {
    apiKeyEnvVars[envName] = keyMap.get(providerId) || '';
  }

  return apiKeyEnvVars;
};

const sanitizeLogMessage = (logMessage: string): string => {
  return logMessage.replace(BACKEND_SOURCE_DIRECTORY_PATTERN, '[backend]');
};

// ── SRT (Sandbox Runtime) availability detection ──

let srtAvailable: boolean | null = null;

const isSrtAvailable = (): boolean => {
  if (srtAvailable !== null) return srtAvailable;

  try {
    execSync(`${SRT_BINARY_PATH} echo test`, { stdio: 'pipe', timeout: SRT_CHECK_TIMEOUT_MS });
    srtAvailable = true;
  } catch {
    log.warn('sandbox-runtime not available, falling back to application-level restrictions');
    srtAvailable = false;
  }
  return srtAvailable;
};

const SRT_ALLOWED_DOMAINS = [
  'api.anthropic.com', '*.anthropic.com',
  'api.openai.com', '*.openai.com',
  'generativelanguage.googleapis.com', '*.googleapis.com',
  'api.x.ai',
  'api.groq.com',
  'openrouter.ai',
  'api.tavily.com',
  'mcp.context7.com', 'mcp.excalidraw.com', 'mcp.notion.com', 'mcp.canva.com',
  'stitch.googleapis.com',
  'registry.npmjs.org', '*.npmjs.org',
  'pypi.org', '*.pypi.org', 'files.pythonhosted.org',
  'github.com', '*.github.com', 'api.githubcopilot.com',
];

const buildSrtConfig = (cwd: string) => {
  const homeDirectory = process.env.HOME || '';

  return {
    filesystem: {
      denyRead: ['~/.ssh', '~/.aws', '~/.gnupg'],
      allowWrite: [
        cwd,
        '/tmp', '/private/tmp',
        `${homeDirectory}/.local/share/opencode`,
        `${homeDirectory}/.config/opencode`,
        `${homeDirectory}/.cache`,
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

const buildFullModeConfig = () => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    external_directory: 'deny',
  },
  plugin: [CUSTOM_PLUGIN_URL],
  mcp: buildMCPConfig(),
  provider: buildProviderModelConfig(),
  agent: buildAgentConfig(),
  experimental: { mcp_timeout: OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS },
});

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
    external_directory: 'allow',
  },
  plugin: [CUSTOM_PLUGIN_URL],
  mcp: buildMCPConfig(),
  provider: buildProviderModelConfig(),
  agent: buildAgentConfig(),
  experimental: { mcp_timeout: OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS },
});

const getSessionConfig = (sandboxMode: boolean) => {
  return sandboxMode ? buildSandboxModeConfig() : buildFullModeConfig();
};

const getSrtConfigPath = (sessionId: string): string => path.join('/tmp', `srt-${sessionId}.json`);

export const startOpencodeServer = (sessionState: SessionState, cwd: string, sandboxMode: boolean = false): Promise<string> => {
  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    const shouldUseSrt = isSrtAvailable();
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (${sandboxMode ? 'SANDBOX' : 'FULL'} mode${shouldUseSrt ? ' + SRT' : ''})`);

    const sessionConfig = getSessionConfig(sandboxMode);

    let serverCommand: string;
    let serverArgs: string[];

    if (shouldUseSrt) {
      const srtConfigPath = getSrtConfigPath(sessionState.sessionId);
      fs.writeFileSync(srtConfigPath, JSON.stringify(buildSrtConfig(cwd)));
      serverCommand = `'${SRT_BINARY_PATH}'`;
      serverArgs = ['--settings', `'${srtConfigPath}'`, OPENCODE_CMD, 'serve', '--port', port.toString()];
    } else {
      serverCommand = OPENCODE_CMD;
      serverArgs = ['serve', '--port', port.toString()];
    }

    const serverProcess = spawn(serverCommand, serverArgs, {
      cwd,
      shell: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        ...buildApiKeyEnvVars(sessionState.username),
        OPENCODE_CONFIG_CONTENT: JSON.stringify(sessionConfig),
        CRUX_SELECTED_MODEL: sessionState.currentModel || '',
        CRUX_SELECTED_PROVIDER: sessionState.currentProvider || '',
        CRUX_IMAGE_MODEL: sessionState.currentImageModel || '',
        CRUX_SESSION_ID: sessionState.sessionId,
        // Custom-plugin tools (memory search, etc.) need this to open the
        // correct per-user sqlite database — without it they'd silently fall
        // back to a global path and leak data across users.
        CRUX_USERNAME: sessionState.username || '',
        CRUX_BACKEND_PORT: String(process.env.PORT || 3000),
      },
    });

    sessionState.serverProcess = serverProcess;

    if (shouldUseSrt) {
      const srtConfigPath = getSrtConfigPath(sessionState.sessionId);
      setTimeout(() => {
        try { fs.unlinkSync(srtConfigPath); } catch {}
      }, SRT_CONFIG_DELETE_DELAY_MS);
    }

    let hasResolvedServerUrl = false;

    serverProcess.stdout?.on('data', (data: Buffer) => {
      const logMessage = sanitizeLogMessage(data.toString());
      sendSSE('log', { type: 'CLI_OUTPUT', message: logMessage, sessionId: sessionState.sessionId });
      // In dev, mirror the OpenCode child's stdout into the backend terminal so
      // tagged plugin logs (e.g. [IMAGE_GEN] showing which image model was used)
      // are actually visible while developing. Prod stays silent — the SSE
      // forward above is enough for the frontend / log dashboards.
      if (isDev) {
        process.stdout.write(logMessage.endsWith('\n') ? logMessage : `${logMessage}\n`);
      }
      if (logMessage.includes('http://') && !hasResolvedServerUrl) {
        hasResolvedServerUrl = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    });

    serverProcess.stderr?.on('data', (data: Buffer) => {
      const sanitizedMessage = sanitizeLogMessage(data.toString());
      log.error(`CLI error (session ${sessionState.sessionId}): ${sanitizedMessage}`);
      sendSSE('log', { type: 'CLI_ERROR', message: sanitizedMessage, sessionId: sessionState.sessionId });
    });

    serverProcess.on('close', (code: number | null) => {
      log.warn(`OpenCode server exited (code ${code}) for session ${sessionState.sessionId}`);
      sendSSE('system', { message: `OpenCode process exited (code: ${code})`, sessionId: sessionState.sessionId });

      sessionState.serverProcess = null;
      sessionState.client = null;

      globalState.usedPorts.delete(sessionState.port);
      globalState.sessions.delete(sessionState.sessionId);

      if (!hasResolvedServerUrl && code !== 0) {
        hasResolvedServerUrl = true;
        reject(new Error(`OpenCode server exited with code ${code}`));
      }
    });

    setTimeout(() => {
      if (!hasResolvedServerUrl) {
        hasResolvedServerUrl = true;
        resolve(`http://127.0.0.1:${port}`);
      }
    }, SERVER_READY_TIMEOUT_MS);
  });
};

function createPooledFetch() {
  const dispatcher = new UndiciAgent({
    keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
    keepAliveMaxTimeout: KEEP_ALIVE_MAX_TIMEOUT_MS,
    connections: UNIDICI_CONNECTION_COUNT,
    pipelining: UNIDICI_PIPELINING,
  });

  return (request: Request): Promise<Response> => {
    (request as any).timeout = false;
    return fetch(request, { dispatcher } as any);
  };
}

export const createClient = (sessionState: SessionState, serverUrl: string): OpencodeClient => {
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  const username = process.env.OPENCODE_SERVER_USERNAME || 'opencode';

  const clientConfig: any = {
    baseUrl: serverUrl,
    fetch: createPooledFetch(),
  };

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

// ── Session Client API ──

export const authenticate = async (sessionState: SessionState, providerId: string, apiKey: string): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  await sessionState.client.auth.set({
    path: { id: providerId },
    body: { type: 'api', key: apiKey },
  });
};

export const createSession = async (sessionState: SessionState, title: string = 'OpenWork Session'): Promise<Session> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  const sessionResponse: any = await sessionState.client.session.create({
    body: { title },
  });

  sessionState.opencodeSession = sessionResponse.data || sessionResponse;

  if (!sessionState.opencodeSession!.id && (sessionState.opencodeSession as any).name) {
    (sessionState.opencodeSession as any).id = (sessionState.opencodeSession as any).name;
  }

  return sessionState.opencodeSession!;
};

export const killSessionServer = async (sessionState: SessionState): Promise<void> => {
  if (sessionState.serverProcess) {
    const pid = sessionState.serverProcess.pid;

    try {
      if (pid) {
        if (process.platform === 'win32') {
          await new Promise<void>((resolve) => {
            const killProc = spawn('taskkill', ['/F', '/T', '/PID', pid.toString()], {
              shell: true,
              stdio: 'ignore',
            });
            killProc.on('close', () => resolve());
            setTimeout(resolve, WINDOWS_KILL_TIMEOUT_MS);
          });
        } else {
          try {
            process.kill(-pid);
          } catch {
            process.kill(pid);
          }
        }
      }
    } catch {
    }

    sessionState.serverProcess = null;
    await new Promise(resolve => setTimeout(resolve, SERVER_SHUTDOWN_DELAY_MS));
  }
};

export const getSession = async (sessionState: SessionState, sessionId: string): Promise<Session | null> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  try {
    const sessionResponse: any = await sessionState.client.session.get({
      path: { id: sessionId },
    });
    return sessionResponse.data || sessionResponse;
  } catch (error: any) {
    log.debug(`Session ${sessionId} not found:`, error.message);
    return null;
  }
};
