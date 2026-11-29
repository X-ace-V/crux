// services/session/opencode.ts
import { spawn, execSync } from 'child_process';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { Session } from '@opencode-ai/sdk';
import fs from 'fs';
import { OPENCODE_CMD } from '../../config.js';
import { getOpencodeRuntimeEnv } from './opencodeRuntime.js';
import { globalState, SessionState, OpencodeClient } from '../../state.js';
import { sendSSE } from '../sse.js';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { buildMCPConfig } from '../mcp/mcp.js';
import { buildUserPluginUrls } from '../plugins/customPlugins.js';
import { buildProviderModelConfig } from '../../config/modelConfig.js';
import { getAllProviderKeys } from '../storage/apiKeys.js';
import { catalogEnvVar } from '../providers/opencodeCatalog.js';
import { getConnectedSubscriptionIds } from '../storage/subscriptions.js';
import { buildAgentConfig } from '../../config/agentRegistry.js';
import { createLogger } from '../../utils/logger.js';
import { backendSecret, PROJECT_ROOT, isDev, INTERNAL_API_SECRET, childProcessEnv } from '../../config/env.js';
import { runWithUserDb, markInFlightAssistantInterrupted } from '../storage/database.js';
import { Agent as UndiciAgent } from 'undici';

const log = createLogger('OPENCODE');

const PROVIDER_ENV_MAP: Record<string, string> = {
  google: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  xai: 'XAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  // One key drives both the opencode (Zen) and opencode-go (Go) providers.
  opencode: 'OPENCODE_API_KEY',
  tavily: 'TAVILY_API_KEY',
};

const OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS = 120000;
const SERVER_READY_TIMEOUT_MS = 5000;
const SERVER_SHUTDOWN_DELAY_MS = 500;
const KEEP_ALIVE_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_MAX_TIMEOUT_MS = 60_000;
const UNIDICI_CONNECTION_COUNT = 20;
const UNIDICI_PIPELINING = 1;
// Large but bounded idle/stream cap for opencode client calls. Was previously
// `false` (all timeouts disabled), which let a wedged stream hold a connection
// forever. 10m comfortably covers long agent runs while still eventually freeing.
const OPENCODE_STREAM_TIMEOUT_MS = 600_000;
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
  const subscribed = new Set(getConnectedSubscriptionIds(username || undefined));

  // Nothing per-user to scope (no keys AND no subs) — let process.env pass through.
  if (storedKeys.length === 0 && subscribed.size === 0) return {};

  // Explicitly set ALL provider vars. Absent keys get empty string to prevent
  // stale process.env values from leaking (e.g. user deletes Tavily key but
  // backend .env still has TAVILY_API_KEY).
  const keyMap = new Map(storedKeys.map(provider => [provider.id, provider.apiKey]));
  const apiKeyEnvVars: Record<string, string> = {};

  for (const [providerId, envName] of Object.entries(PROVIDER_ENV_MAP)) {
    // A connected subscription takes precedence over any saved API key: blank the
    // key env so the injected OAuth token is the ONLY credential opencode sees for
    // that provider (otherwise an api key + oauth would both be present).
    apiKeyEnvVars[envName] = subscribed.has(providerId) ? '' : (keyMap.get(providerId) || '');
  }

  // Long-tail providers (connected via the catalog picker) aren't in the static
  // map — inject each under the env var the opencode catalog declares for it
  // (e.g. cohere → COHERE_API_KEY) so opencode can authenticate them as well.
  for (const [providerId, apiKey] of keyMap) {
    if (PROVIDER_ENV_MAP[providerId] || subscribed.has(providerId)) continue;
    const envName = catalogEnvVar(providerId) ?? `${providerId.toUpperCase().replace(/-/g, '_')}_API_KEY`;
    apiKeyEnvVars[envName] = apiKey;
  }

  return apiKeyEnvVars;
};

const sanitizeLogMessage = (logMessage: string): string => {
  return logMessage.replace(BACKEND_SOURCE_DIRECTORY_PATTERN, '[backend]');
};

// `cwd` is the user's connected folder; passed through so `buildAgentConfig` can scan
// `<cwd>/.agents/` and bundle project-folder subagents into OPENCODE_CONFIG_CONTENT.
// Without this, opencode's Task tool rejects those agents as invalid `subagent_type`
// values even though they're discoverable via the live agent listing.
// `gateBash` (desktop/overlay only) flips bash to opencode's 'ask' so every
// command emits a permission.asked event our handler resolves — full_access
// auto-approves, no_access prompts the user Allow/Deny. Channels/extension pass
// false and keep bash 'allow' (no prompt), exactly as before.
const buildFullModeConfig = async (cwd: string, username?: string | null, gateBash: boolean = false) => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    webfetch: 'allow',
    // Connected folder: the agent reads, writes, and runs commands freely
    // ANYWHERE inside it (incl. subfolders) with no per-action prompt.
    // external_directory: 'allow' lets full-mode sessions reach paths outside
    // the connected folder too — users often keep related work in sibling
    // directories and need the agent to operate across them. Sandbox mode
    // (buildSandboxModeConfig) keeps this 'deny' so isolation still holds.
    read: 'allow',
    write: 'allow',
    edit: 'allow',
    bash: gateBash ? 'ask' : 'allow',
    glob: 'allow',
    grep: 'allow',
    list: 'allow',
    patch: 'allow',
    notebook_edit: 'allow',
    external_directory: 'allow',
  },
  plugin: [CUSTOM_PLUGIN_URL, ...buildUserPluginUrls(username)],
  mcp: await buildMCPConfig(),
  provider: buildProviderModelConfig(username || undefined),
  agent: buildAgentConfig(cwd),
  experimental: { mcp_timeout: OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS },
});

const buildSandboxModeConfig = async (cwd: string, username?: string | null, gateBash: boolean = false) => ({
  permission: {
    question: 'deny',
    websearch: 'allow',
    webfetch: 'allow',
    read: 'allow',
    write: 'allow',
    edit: 'allow',
    bash: gateBash ? 'ask' : 'allow',
    glob: 'allow',
    grep: 'allow',
    list: 'allow',
    patch: 'allow',
    notebook_edit: 'allow',
    // Sandbox mode: in-sandbox read/write/bash stay 'allow'. Outside paths flow
    // through the same approval pipeline as bash: 'ask' emits permission.asked,
    // which full_access auto-approves and no_access surfaces as an Allow/Deny
    // prompt — a hard 'deny' never reaches the UI, so users with full access
    // still had Desktop writes silently rejected. Headless surfaces (channels,
    // extension) pass gateBash=false and keep 'deny': their permission.asked
    // would be auto-approved with nobody watching, so prompt injection could
    // reach arbitrary host paths.
    external_directory: gateBash ? 'ask' : 'deny',
  },
  plugin: [CUSTOM_PLUGIN_URL, ...buildUserPluginUrls(username)],
  mcp: await buildMCPConfig(),
  provider: buildProviderModelConfig(username || undefined),
  agent: buildAgentConfig(cwd),
  experimental: { mcp_timeout: OPENCODE_EXPERIMENTAL_MCP_TIMEOUT_MS },
});

// `username` scopes the provider config: saved local endpoints (Ollama etc.)
// are per-user, so the spawned server only advertises that user's endpoints.
const getSessionConfig = (sandboxMode: boolean, cwd: string, username?: string | null, gateBash: boolean = false) => {
  return sandboxMode ? buildSandboxModeConfig(cwd, username, gateBash) : buildFullModeConfig(cwd, username, gateBash);
};

export const startOpencodeServer = async (sessionState: SessionState, cwd: string, sandboxMode: boolean = false): Promise<string> => {
  const sessionConfig = await getSessionConfig(sandboxMode, cwd, sessionState.username, sessionState.bashGated);

  return new Promise((resolve, reject) => {
    const port = sessionState.port;
    log.info(`Spawning ${OPENCODE_CMD} on port ${port}... (${sandboxMode ? 'SANDBOX' : 'FULL'} mode)`);

    const childEnv: NodeJS.ProcessEnv = {
      ...childProcessEnv(),
      // Pin opencode's data/config/cache/state to a Crux-private tree so a user's
      // global opencode (and its forward-only db migrations) can never touch ours.
      ...getOpencodeRuntimeEnv(),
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
      // Plugin tools send this on /api/internal/* calls (see custom-plugin/connector-tools.ts).
      INTERNAL_API_SECRET,
      // opencode serve requires Basic auth with this; scrubbed from process.env at boot.
      ...(backendSecret('OPENCODE_SERVER_PASSWORD') ? { OPENCODE_SERVER_PASSWORD: backendSecret('OPENCODE_SERVER_PASSWORD') } : {}),
      // Agent skills shell out to Python (docx/xlsx/pdf builders). Without
      // this, every invocation scatters __pycache__ directories next to our
      // skill scripts and dirties the worktree.
      PYTHONDONTWRITEBYTECODE: '1',
    };

    // A subscribed provider must use its auth.json OAuth credential. Its api-key
    // env var has to be ABSENT — not '': opencode reads an explicitly-set empty
    // string as an (invalid) api key and uses THAT instead of falling through to
    // the oauth token, which surfaces to the user as "API key is not set".
    // buildApiKeyEnvVars blanks subscribed providers to ''; delete those here so
    // opencode resolves the oauth credential from auth.json instead.
    for (const subscribedId of getConnectedSubscriptionIds(sessionState.username || undefined)) {
      const envName = PROVIDER_ENV_MAP[subscribedId];
      if (envName) delete childEnv[envName];
    }

    // opencode Zen/Go free models work ONLY keyless. buildApiKeyEnvVars sets every
    // mapped env to '' when no key is saved, but opencode reads an empty
    // OPENCODE_API_KEY as an invalid key (Bearer with no token -> AuthError) and
    // blocks even the free models. Delete it when empty so opencode sends no
    // Authorization header (free models resolve; paid models 402 cleanly).
    if (!childEnv.OPENCODE_API_KEY) delete childEnv.OPENCODE_API_KEY;

    const serverProcess = spawn(OPENCODE_CMD, ['serve', '--port', port.toString()], {
      cwd,
      shell: true,
      stdio: 'pipe',
      env: childEnv,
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
      // Match opencode's actual startup banner ("opencode server listening on
      // http://…") rather than a bare 'http://' substring — otherwise any log
      // line that merely contains a URL resolves startup prematurely.
      if (logMessage.includes('opencode server listening') && !hasResolvedServerUrl) {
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

    setTimeout(async () => {
      if (hasResolvedServerUrl) return;
      // The listening banner never arrived in the window. Instead of optimistically
      // handing back a URL for a possibly-dead server, probe the port: resolve only
      // if it actually answers (any HTTP response, incl. 401/404, means it's up),
      // otherwise reject so session creation fails loudly.
      const serverUrl = `http://127.0.0.1:${port}`;
      try {
        await fetch(serverUrl, { method: 'GET' });
        if (!hasResolvedServerUrl) {
          hasResolvedServerUrl = true;
          resolve(serverUrl);
        }
      } catch {
        if (!hasResolvedServerUrl) {
          hasResolvedServerUrl = true;
          reject(new Error(`OpenCode server did not become ready within ${SERVER_READY_TIMEOUT_MS}ms`));
        }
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
    (request as any).timeout = OPENCODE_STREAM_TIMEOUT_MS;
    return fetch(request, { dispatcher } as any);
  };
}

export const createClient = (sessionState: SessionState, serverUrl: string): OpencodeClient => {
  const password = backendSecret('OPENCODE_SERVER_PASSWORD');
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

  // Pin the session to its working directory (sandbox or connected folder) so the
  // agent's tools resolve relative paths and write output HERE. Without it, opencode
  // falls back to os.tmpdir() ($TMPDIR/opencode/) — files land outside both roots the
  // Explorer scans, so they exist on disk but never surface in the UI.
  const sessionDirectory = sessionState.isSandboxMode ? sessionState.sandboxPath : sessionState.folderPath;

  const sessionResponse: any = await sessionState.client.session.create({
    ...(sessionDirectory ? { query: { directory: sessionDirectory } } : {}),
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
