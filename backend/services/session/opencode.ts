// services/session/opencode.ts
import { spawn, execSync } from 'child_process';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { Session } from '@opencode-ai/sdk';
import fs from 'fs';
import { OPENCODE_CMD, CRUX_DATA_DIR } from '../../config.js';
import { globalState, SessionState, OpencodeClient } from '../../state.js';
import { sendSSE } from '../sse.js';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { buildMCPConfig } from '../mcp/mcp.js';
import { buildProviderModelConfig } from '../../config/modelConfig.js';
import { getAllProviderKeys } from '../storage/apiKeys.js';
import { buildAgentConfig } from '../../config/agentRegistry.js';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT, isDev } from '../../config/env.js';
import { runWithUserDb, markInFlightAssistantInterrupted } from '../storage/database.js';
import { Agent as UndiciAgent } from 'undici';

const log = createLogger('OPENCODE');

const PROVIDER_ENV_MAP: Record<string, string> = {
  google: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  xai: 'XAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  tavily: 'TAVILY_API_KEY',
};

const OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS = 120000;
const SERVER_READY_TIMEOUT_MS = 5000;
const SERVER_SHUTDOWN_DELAY_MS = 500;
const KEEP_ALIVE_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_MAX_TIMEOUT_MS = 60_000;
const UNIDICI_CONNECTION_COUNT = 20;
const UNIDICI_PIPELINING = 1;
const WINDOWS_KILL_TIMEOUT_MS = 2000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Two production environments with different files on disk:
//   • hosted (Render) — source tree present, bundle absent (build:hosted is
//     just tsc, never runs esbuild.plugin.cjs)
//   • packaged Electron — bundle present; bundled `server.mjs` already inlines
//     ../utils/logger and friends, so loading the .ts source would fail to
//     resolve those imports (silently, opencode just skips the plugin).
// Branching on NODE_ENV alone can't tell them apart (both are 'production'),
// so we use process.resourcesPath — set only by Electron at runtime. When
// present we are inside a packaged install; bundle is the only working option.
// Outside Electron (dev tsx, hosted Render Node), use the .ts source so plugin
// edits don't require a rebuild. Without this gate, every packaged-build AI
// session loads zero custom tools and the user notices nothing — the plugin
// failure is invisible because opencode doesn't surface plugin-load errors.
const isElectronPackaged = !!(process as any).resourcesPath;
const CUSTOM_PLUGIN_URL = ((): string => {
  const sourcePath = path.resolve(PROJECT_ROOT, 'custom-plugin/custom-tools.ts');
  const bundlePath = path.resolve(PROJECT_ROOT, 'custom-plugin/custom-tools.bundle.mjs');
  // pathToFileURL, not `file://${p}` — on Windows the latter yields a malformed
  // `file://C:\…` (backslashes, missing slash) that the Bun plugin loader can't
  // resolve, so the plugin silently fails to load on Windows builds.
  if (isElectronPackaged) return pathToFileURL(bundlePath).href;
  return fs.existsSync(sourcePath) ? pathToFileURL(sourcePath).href : pathToFileURL(bundlePath).href;
})();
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

// Appended to every agent's system prompt via opencode's `instructions` so the
// agent runs build/dev/test commands in the correct PROJECT subfolder of the
// connected directory — without the user having to point it there. The shell's
// cwd resets to the connected root on each command, so it must cd in-line.
const AGENT_WORKDIR_INSTRUCTIONS = `# Working directory — running commands in subprojects

The connected folder may be a container holding one or more project subfolders,
each with its own manifest (package.json, pyproject.toml, Cargo.toml, go.mod,
etc.). The connected root is often NOT the runnable project — its manifest may
be missing or belong to a different app.

Before any install / build / test / run / dev command, determine the correct
project directory: the nearest ancestor of the relevant files that contains the
matching manifest. If the connected root has no manifest but exactly one
subfolder does, that subfolder is the project.

Run the command FROM that directory. Your shell resets to the connected root on
every command, so put the cd and the command in ONE invocation, e.g.:
    cd <subfolder> && npm run dev
Never run a project command from the connected root when its manifest lives in a
subfolder, and use that subfolder's own scripts and node_modules/.bin.

Long-running processes (dev servers, watchers) must OUTLIVE the command — a
bare \`&\` is NOT enough, it gets killed when the command returns. Detach them
with output redirected to a log so they survive, e.g.:
    cd <subfolder> && nohup npm run dev > /tmp/<name>.log 2>&1 & disown
(use \`nohup ... & disown\`, NOT \`setsid\` — macOS does not have setsid). Never
run a server in the foreground (it blocks the turn). Then report the URL/port.
`;

// opencode's `instructions` takes file PATHS, so materialize the text to a stable
// file once — the content lives in code, so it ships regardless of the build.
const AGENT_INSTRUCTIONS_PATH = ((): string | null => {
  try {
    fs.mkdirSync(CRUX_DATA_DIR, { recursive: true });
    const filePath = path.join(CRUX_DATA_DIR, 'agent-workdir-instructions.md');
    fs.writeFileSync(filePath, AGENT_WORKDIR_INSTRUCTIONS);
    return filePath;
  } catch (err) {
    log.warn(`Could not write agent work-dir instructions: ${err}`);
    return null;
  }
})();

// `cwd` is the user's connected folder; passed through so `buildAgentConfig` can scan
// `<cwd>/.agents/` and bundle project-folder subagents into OPENCODE_CONFIG_CONTENT.
// Without this, opencode's Task tool rejects those agents as invalid `subagent_type`
// values even though they're discoverable via the live agent listing.
const buildFullModeConfig = (cwd: string, username?: string | null) => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    webfetch: 'allow',
    // Connected folder: the agent reads, writes, and runs commands freely
    // ANYWHERE inside it (incl. subfolders) with no per-action prompt;
    // external_directory: 'deny' still walls it off from anything outside.
    read: 'allow',
    write: 'allow',
    edit: 'allow',
    bash: 'allow',
    glob: 'allow',
    grep: 'allow',
    list: 'allow',
    patch: 'allow',
    notebook_edit: 'allow',
    external_directory: 'deny',
  },
  ...(AGENT_INSTRUCTIONS_PATH ? { instructions: [AGENT_INSTRUCTIONS_PATH] } : {}),
  plugin: [CUSTOM_PLUGIN_URL],
  mcp: buildMCPConfig(),
  provider: buildProviderModelConfig(username || undefined),
  agent: buildAgentConfig(cwd),
  experimental: { mcp_timeout: OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS },
});

const buildSandboxModeConfig = (cwd: string, username?: string | null) => ({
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
  ...(AGENT_INSTRUCTIONS_PATH ? { instructions: [AGENT_INSTRUCTIONS_PATH] } : {}),
  plugin: [CUSTOM_PLUGIN_URL],
  mcp: buildMCPConfig(),
  provider: buildProviderModelConfig(username || undefined),
  agent: buildAgentConfig(cwd),
  experimental: { mcp_timeout: OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS },
});

// `username` scopes the provider config: saved local endpoints (Ollama etc.)
// are per-user, so the spawned server only advertises that user's endpoints.
const getSessionConfig = (sandboxMode: boolean, cwd: string, username?: string | null) => {
  return sandboxMode ? buildSandboxModeConfig(cwd, username) : buildFullModeConfig(cwd, username);
};

export const startOpencodeServer = (sessionState: SessionState, cwd: string, sandboxMode: boolean = false): Promise<string> => {
  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (${sandboxMode ? 'SANDBOX' : 'FULL'} mode)`);

    const sessionConfig = getSessionConfig(sandboxMode, cwd, sessionState.username);

    const serverProcess = spawn(OPENCODE_CMD, ['serve', '--port', port.toString()], {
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
        // Image-gen plugin writes generated images here so the agent's bash
        // can cp them from a stable absolute path. Empty in the unlikely case
        // of a session created without a sandbox — plugin falls back to tmpdir.
        CRUX_SANDBOX_PATH: sessionState.sandboxPath || '',
        CRUX_BACKEND_PORT: String(process.env.CRUX_BACKEND_PORT || process.env.PORT || 3000),
        // Agent skills shell out to Python (docx/xlsx/pdf builders). Without
        // this, every invocation scatters __pycache__ directories next to our
        // skill scripts and dirties the worktree.
        PYTHONDONTWRITEBYTECODE: '1',
      },
    });

    sessionState.serverProcess = serverProcess;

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
      // Intentional shutdown flipped isShuttingDown before sending the kill
      // signal (see sessionManager.stopSession). Windows' taskkill /F always
      // yields a non-zero exit code, so without this gate every user-initiated
      // tab close would masquerade as a crash and fire OPENCODE_CRASHED.
      const intentional = sessionState.isShuttingDown;

      if (intentional) {
        log.info(`OpenCode server shut down cleanly for session ${sessionState.sessionId}`);
      } else {
        log.warn(`OpenCode server exited (code ${code}) for session ${sessionState.sessionId}`);
      }
      sendSSE('system', { message: `OpenCode process exited (code: ${code})`, sessionId: sessionState.sessionId });

      // If the child died *after* the session was serving requests (i.e. the
      // URL had already resolved), it's a mid-session crash — emit a typed
      // error event so the frontend can render a specific "OpenCode crashed"
      // message instead of treating this as a generic disconnect. Skip for
      // clean exits (code === 0), intentional shutdowns, and for never-started
      // sessions (the rejected startOpencodeServer promise already surfaces
      // those as creation errors).
      if (hasResolvedServerUrl && code !== 0 && !intentional) {
        sendSSE('error', {
          code: 'OPENCODE_CRASHED',
          sessionId: sessionState.sessionId,
          message: `OpenCode server exited unexpectedly (code ${code}). The session has been terminated.`,
          exitCode: code,
        });

        // Persist the in-flight assistant message as 'interrupted' so the chat
        // history doesn't resurface a ghost bubble on refresh. Close handlers
        // run outside a request context, so we need an explicit DB scope.
        if (sessionState.username) {
          const username = sessionState.username;
          void runWithUserDb(username, async () => {
            try {
              const markedId = await markInFlightAssistantInterrupted(sessionState.sessionId);
              if (markedId) {
                log.info(`Marked assistant ${markedId} as interrupted for session ${sessionState.sessionId}`);
              }
            } catch (err) {
              log.warn(`markInFlightAssistantInterrupted failed for ${sessionState.sessionId}: ${(err as Error)?.message || err}`);
            }
          }).catch(() => { /* scope error already logged */ });
        }
      }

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
