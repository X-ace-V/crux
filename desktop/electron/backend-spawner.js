// electron/backend-spawner.js
// Spawns and supervises the Crux local backend. Picks a free port from a
// fixed range, starts the child, polls /api/health until ready, and restarts
// on crash with bounded backoff.
//
// Two modes:
//   - dev (app.isPackaged === false): runs `tsx server-local.ts` against the
//     source tree at process.env.CRUX_BACKEND_DEV_PATH (default below).
//     Fast iteration, hits the same .env file as `npm run dev`.
//   - prod: runs `node <resources>/backend/server.mjs` against the bundled
//     output produced by esbuild.local.cjs and shipped via extraResources.

import net from 'net';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { spawn } from 'child_process';
import { app } from 'electron';

const PORT_RANGE_START = 47561;
const PORT_RANGE_END = 47570;
const HEALTH_POLL_INTERVAL_MS = 200;
const HEALTH_TIMEOUT_MS = 30_000;
const RESTART_WINDOW_MS = 60_000;
const MAX_RESTARTS_PER_WINDOW = 3;
const KILL_GRACE_MS = 3_000;

// Monorepo layout: the desktop app lives at <repo>/desktop, the backend at <repo>/backend.
const probeBackendPaths = () => [path.join(path.dirname(app.getAppPath()), 'backend')];

const isWindows = process.platform === 'win32';

// In packaged builds we never write spawner output to disk or stdout.
const isPackaged = () => app.isPackaged;

let child = null;
let restartTimestamps = [];
let supervising = true;
let chosenPort = null;
// Set when the backend exits with a reason restarting can't fix (see FATAL_EXITS).
let fatalExit = null;
let startupDone = false;

// Backend boot errors a restart can't fix: stderr marker -> error code main.js shows a dialog for.
// The marker is the message thrown by backend/lib/encryption.ts verifyEncryptionKeyCheck.
const FATAL_EXITS = [
  { marker: 'ENCRYPTION_KEY does not match', code: 'ENCRYPTION_KEY_MISMATCH' },
];

const log = (...args) => {
  if (isPackaged()) return;
  const line = `[backend-spawner ${new Date().toISOString()}] ${args.join(' ')}\n`;
  // Swallow EPIPE: when the dev parent (concurrently/electron-vite) is killed
  // while Electron is still alive, stdout's pipe goes dead and synchronous
  // writes crash the main process with an uncaught EPIPE. Logging is best-effort.
  try { process.stdout.write(line); } catch { /* parent stdout gone — ignore */ }
};

const tryListen = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });

const findFreePort = async () => {
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) {
    if (await tryListen(p)) return p;
  }
  throw new Error(`No free port in range ${PORT_RANGE_START}-${PORT_RANGE_END}`);
};

const resolveDevBackendPath = () => {
  const envPath = process.env.CRUX_BACKEND_DEV_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = probeBackendPaths();
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      log(`found backend at ${candidate}`);
      return candidate;
    }
  }

  throw new Error(
    `Backend source not found. Set CRUX_BACKEND_DEV_PATH env var or ensure ../backend exists relative to ${app.getAppPath()}.\nProbed: ${candidates.join(', ')}`,
  );
};

// Resolve the command + args to spawn the backend. Returns { cmd, args, cwd }.
const buildSpawnTarget = () => {
  if (app.isPackaged) {
    // Packaged install: server.cjs (the esbuild bundle) lives under
    // extraResources next to node_modules for the externalized native modules.
    // Run it with Electron's own binary in node-mode (ELECTRON_RUN_AS_NODE=1)
    // instead of shipping a separate Node runtime.
    const bundled = path.join(process.resourcesPath, 'backend', 'server.cjs');
    return {
      cmd: process.execPath,
      args: [bundled],
      cwd: path.dirname(bundled),
      runAsNode: true,
    };
  }

  const backendDir = resolveDevBackendPath();
  const tsxBin = path.join(backendDir, 'node_modules', '.bin', isWindows ? 'tsx.cmd' : 'tsx');
  if (!fs.existsSync(tsxBin)) {
    throw new Error(`tsx not found at ${tsxBin}. Run \`npm install\` in the backend dir first.`);
  }
  return { cmd: tsxBin, args: ['server-local.ts'], cwd: backendDir, runAsNode: false };
};

// Resolves the platform-specific opencode binary shipped via extraResources
// in packaged installs. In dev returns null — the backend's PATH lookup
// (config.ts:resolveOpencodeCmd) handles it instead.
const resolvePackagedOpencodePath = () => {
  if (!app.isPackaged) return null;
  const platformArch = `${process.platform}-${process.arch}`;
  const binaryName = isWindows ? 'opencode.exe' : 'opencode';
  const candidate = path.join(process.resourcesPath, 'opencode', platformArch, binaryName);
  if (fs.existsSync(candidate)) {
    if (!isWindows) {
      // Unix permissions don't survive most asar/extraResources flows
      try { fs.chmodSync(candidate, 0o755); } catch { /* best effort */ }
    }
    return candidate;
  }
  log(`packaged opencode binary missing at ${candidate}`);
  return null;
};

const waitForHealth = (port) => {
  const url = `http://127.0.0.1:${port}/api/health`;
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const probe = () => {
      const req = http.get(url, (res) => {
        if (res.statusCode === 200) {
          res.resume();
          resolve();
          return;
        }
        res.resume();
        scheduleNext();
      });
      req.on('error', scheduleNext);
      req.setTimeout(2_000, () => req.destroy());
    };
    const scheduleNext = () => {
      if (fatalExit) {
        reject(fatalExit);
        return;
      }
      if (Date.now() >= deadline) {
        reject(new Error(`Backend did not become healthy on port ${port} within ${HEALTH_TIMEOUT_MS / 1000}s`));
        return;
      }
      setTimeout(probe, HEALTH_POLL_INTERVAL_MS);
    };
    probe();
  });
};

const launchChild = (port, target) => {
  const opencodePath = resolvePackagedOpencodePath();

  const env = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || (app.isPackaged ? 'production' : 'development'),
    CRUX_BACKEND_PORT: String(port),
    CRUX_APP_VERSION: app.getVersion(),
    // CRUX_DATA_DIR is set by electron/main.js to the Crux root (a dev-only
    // CRUX_DATA_DIR override included). Forward it explicitly so the backend
    // never falls back to its own resolver.
    ...(process.env.CRUX_DATA_DIR ? { CRUX_DATA_DIR: process.env.CRUX_DATA_DIR } : {}),
    // CRUX_OPENCODE_PATH is set in packaged installs only — points at the
    // platform-specific binary shipped via extraResources. In dev the backend
    // falls back to its PATH lookup (whatever the developer has installed
    // globally), which mirrors the pre-bundling behavior.
    ...(opencodePath ? { CRUX_OPENCODE_PATH: opencodePath } : {}),
    // Live Assist AX helper: prebuilt + code-signed in the bundle (mac only,
    // scripts/build-ax-helper.cjs). In dev the backend compiles it on demand.
    ...(app.isPackaged && process.platform === 'darwin'
      ? { CRUX_AX_HELPER_PATH: path.join(process.resourcesPath, 'bin', 'crux-ax-snapshot') }
      : {}),
    // ELECTRON_RUN_AS_NODE makes process.execPath behave like plain node.
    // Required when we spawn the bundled .mjs via the Electron binary in
    // packaged installs (so we can ship one runtime instead of bundling node).
    ...(target.runAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    // Per-install token from main-process safeStorage. The backend accepts a
    // request only if it carries this; the renderer gets it via IPC.
    ...(startupLocalToken ? { CRUX_LOCAL_TOKEN: startupLocalToken } : {}),
    // Per-install encryption key from main-process safeStorage. Override
    // any value in the bundle's bundled .env (which would be the dev-time
    // value, not safe to ship). When absent the backend's
    // ensureEncryptionKey() falls back to whatever .env / process.env had
    // — fine in dev, blows up loud in packaged builds without C17.
    ...(startupEncryptionKey ? { ENCRYPTION_KEY: startupEncryptionKey } : {}),
    // Per-install random password for the spawned opencode HTTP server.
    // Both the local backend (which calls opencode) and the opencode child
    // (which validates Authorization headers) inherit the same value via
    // process.env, so they agree without coordination. Default username is
    // 'opencode' — backend's services/session/opencode.ts already handles that.
    ...(startupOpencodeServerPassword ? { OPENCODE_SERVER_PASSWORD: startupOpencodeServerPassword } : {}),
    // Per-install OAuth state secret from main-process safeStorage. The bundled
    // backend signs the MCP custom-OAuth state JWT with it (services/mcp/
    // mcpAuth.ts). Local runtime treats it as optional at boot, so without this
    // the Google Workspace OAuth connector fails demanding a 32+ char secret.
    ...(startupOAuthStateSecret ? { OAUTH_STATE_SECRET: startupOAuthStateSecret } : {}),
    // Enable opencode's EXA-powered web search tools. Opencode reads this
    // when it boots — the local backend forwards process.env when spawning
    // the opencode child, so setting it here is enough.
    OPENCODE_ENABLE_EXA: '1',
    LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  };

  // On Windows, child_process.spawn cannot execute `.cmd`/`.bat` files
  // directly without `shell: true` — Node 20 requires the cmd interpreter
  // for batch shims. The packaged path (node + .mjs) doesn't need a shell.
  const useShell = isWindows && target.cmd.toLowerCase().endsWith('.cmd');

  log(`spawning ${target.cmd} ${target.args.join(' ')} on port ${port} (shell=${useShell})`);
  const proc = spawn(target.cmd, target.args, {
    cwd: target.cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: useShell,
  });

  proc.on('error', (err) => {
    log(`spawn error: ${err?.message || err}`);
  });

  // Forward child output to our stdio in dev. Wrap in try/catch: if the parent
  // process's stdout/stderr pipe is gone (e.g. the launcher that owned the pipe
  // was killed while Electron stays alive), a raw write throws EPIPE
  // synchronously and, being uncaught, crashes the whole main process. Logging
  // is best-effort — swallow the broken-pipe error like log() already does.
  proc.stdout.on('data', (chunk) => {
    if (isPackaged()) return;
    try { process.stdout.write(chunk); } catch { /* parent stdout gone — ignore */ }
  });
  // Keep the stderr tail so the supervisor can tell a known fatal boot error from a crash.
  proc.stderrTail = '';
  proc.stderr.on('data', (chunk) => {
    proc.stderrTail = (proc.stderrTail + chunk.toString('utf8')).slice(-8192);
    if (isPackaged()) return;
    try { process.stderr.write(chunk); } catch { /* parent stderr gone — ignore */ }
  });

  return proc;
};

const recordRestart = () => {
  const now = Date.now();
  restartTimestamps = restartTimestamps.filter((t) => now - t < RESTART_WINDOW_MS);
  restartTimestamps.push(now);
  return restartTimestamps.length;
};

const attachSupervisor = (proc, port, target, onCrashFatal) => {
  proc.once('exit', (code, signal) => {
    if (!supervising) {
      log(`backend exited (code=${code}, signal=${signal}). Shutdown requested, not restarting`);
      return;
    }
    const fatal = FATAL_EXITS.find((f) => proc.stderrTail?.includes(f.marker));
    if (fatal) {
      const line = proc.stderrTail.split('\n').find((l) => l.includes(fatal.marker)) || fatal.marker;
      fatalExit = Object.assign(new Error(line.replace(/^\s*\w*Error:\s*/, '').trim()), { code: fatal.code });
      log(`backend exited with ${fatal.code}. Not restarting`);
      if (startupDone) onCrashFatal?.(fatalExit);
      return;
    }
    const count = recordRestart();
    log(`backend exited unexpectedly (code=${code}, signal=${signal}). Restart attempt ${count}/${MAX_RESTARTS_PER_WINDOW} within ${RESTART_WINDOW_MS / 1000}s.`);
    if (count > MAX_RESTARTS_PER_WINDOW) {
      log('restart budget exceeded. Giving up');
      onCrashFatal?.(new Error('Backend keeps crashing'));
      return;
    }
    const restarted = launchChild(port, target);
    child = restarted;
    attachSupervisor(restarted, port, target, onCrashFatal);
  });
};

let startupLocalToken = null;
let startupEncryptionKey = null;
let startupOpencodeServerPassword = null;
let startupOAuthStateSecret = null;

/**
 * Spawn the backend, wait until /api/health is 200, and start supervising.
 * Returns the chosen port. Throws if the backend never becomes healthy.
 *
 * Options:
 *   - localToken              : per-install token (CRUX_LOCAL_TOKEN) every
 *                               authenticated request must carry.
 *   - encryptionKey           : per-install AES key (ENCRYPTION_KEY, 32-byte hex).
 *                               Replaces the global env var pattern; rotation invalidates
 *                               all previously-encrypted MCP tokens.
 *   - opencodeServerPassword  : per-install password for the spawned opencode
 *                               HTTP server. Both the local backend and opencode
 *                               child inherit the same value via process.env.
 *   - onCrashFatal            : called when restart budget is exhausted.
 */
export const startBackend = async ({ onCrashFatal, localToken, encryptionKey, opencodeServerPassword, oauthStateSecret } = {}) => {
  chosenPort = await findFreePort();
  startupLocalToken = localToken || null;
  startupEncryptionKey = encryptionKey || null;
  startupOpencodeServerPassword = opencodeServerPassword || null;
  startupOAuthStateSecret = oauthStateSecret || null;
  log(`chosen port: ${chosenPort}${localToken ? ' (with local token)' : ' (no local token)'}${encryptionKey ? ' (with per-install ENCRYPTION_KEY)' : ' (no ENCRYPTION_KEY override)'}${opencodeServerPassword ? ' (with opencode pw)' : ''}`);

  const target = buildSpawnTarget();
  child = launchChild(chosenPort, target);
  attachSupervisor(child, chosenPort, target, onCrashFatal);

  await waitForHealth(chosenPort);
  startupDone = true;
  log('backend healthy');
  return chosenPort;
};

export const getBackendPort = () => chosenPort;

export const stopBackend = async () => {
  supervising = false;
  if (!child) return;
  log('killing backend');
  try {
    if (isWindows) {
      // taskkill kills the whole tree — tsx spawns node as a child, simple
      // SIGTERM only kills the wrapper and leaves the node process holding
      // the port.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    } else {
      child.kill('SIGTERM');
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { child?.kill('SIGKILL'); } catch { /* already gone */ }
        resolve();
      }, KILL_GRACE_MS);
      child?.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  } catch (err) {
    log(`error during stopBackend: ${err?.message || err}`);
  }
  child = null;
};
