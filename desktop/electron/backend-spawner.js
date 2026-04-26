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
//     Wired in C10 — for now dev path is what we exercise.
//
// Logs both stdout/stderr to %LOCALAPPDATA%\Crux\logs\backend.log so we can
// post-mortem when the renderer can't reach the backend.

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

// Try to find the backend source relative to the Electron app. The two repos
// might be siblings under the same parent OR siblings two levels up (e.g. both
// directly under E:\ on Windows). Probe both before falling back to env var.
const probeBackendPaths = () => {
  const appDir = app.getAppPath();                            // e.g. E:\crux-frontend-rebrand\frontend
  const oneUp = path.dirname(appDir);                         // e.g. E:\crux-frontend-rebrand
  const twoUp = path.dirname(oneUp);                          // e.g. E:\
  return [
    path.join(oneUp, 'opencode-cowork', 'backend'),           // repos are siblings inside same parent dir
    path.join(twoUp, 'opencode-cowork', 'backend'),           // repos are siblings under grandparent (Windows E:\)
    path.join(oneUp, '..', 'opencode-cowork', 'backend'),     // alternate traversal
  ];
};

const isWindows = process.platform === 'win32';

// In packaged builds we never write to stdout or to a log file. Errors that
// matter still flow to the analytics dashboard via the local backend's
// errorTracker → forwarder → /api/analytics/errors. Anything the spawner
// logs in dev mode is purely for the developer's terminal.
//
// Escape hatch for diagnosing failed installs: when the user launches with
// `CRUX_DEBUG_LOG=1` set in their environment, packaged builds also write to
// the log file. Lets us hand a customer one-liner instructions instead of
// shipping a debug build.
const debugLogEnabled = () => process.env.CRUX_DEBUG_LOG === '1';
const isPackaged = () => app.isPackaged && !debugLogEnabled();

let child = null;
let restartTimestamps = [];
let supervising = true;
let chosenPort = null;
let logStream = null;

const log = (...args) => {
  if (isPackaged()) return;
  const line = `[backend-spawner ${new Date().toISOString()}] ${args.join(' ')}\n`;
  process.stdout.write(line);
  if (logStream) logStream.write(line);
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

const ensureLogDir = () => {
  // No log file in packaged builds — keeps user disks clean and prevents
  // diagnostic data from sitting in <userData>/logs/backend.log where it
  // could be read by other processes or accidentally uploaded.
  if (isPackaged()) {
    logStream = null;
    return null;
  }
  const userData = app.getPath('userData');
  const logsDir = path.join(userData, 'logs');
  if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
  const logPath = path.join(logsDir, 'backend.log');
  logStream = fs.createWriteStream(logPath, { flags: 'a' });
  return logPath;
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
    `Backend source not found. Set CRUX_BACKEND_DEV_PATH env var or ensure opencode-cowork/backend exists relative to ${app.getAppPath()}.\nProbed: ${candidates.join(', ')}`,
  );
};

// Resolve the silero-vad.onnx location so the backend doesn't have to guess
// across dev (source tree) vs packaged (extraResources) layouts. We pass the
// absolute path in via CRUX_SILERO_VAD_PATH so the backend has a single,
// authoritative env var and no filesystem probing.
// Silero's official filename is `silero_vad.onnx` (underscore). We check both
// forms so if a dev drops in the hyphenated variant the build still finds it.
const SILERO_VAD_FILENAMES = ['silero_vad.onnx', 'silero-vad.onnx'];

const resolveSileroVadPath = () => {
  const roots = app.isPackaged
    ? [process.resourcesPath]
    : (() => {
        try {
          return [path.join(resolveDevBackendPath(), 'assets')];
        } catch {
          return [];
        }
      })();
  for (const root of roots) {
    for (const name of SILERO_VAD_FILENAMES) {
      const candidate = path.join(root, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  // Return the canonical location even if missing — lets the backend error
  // point at a meaningful path instead of `undefined`.
  return roots[0] ? path.join(roots[0], 'silero_vad.onnx') : null;
};

// Resolve the command + args to spawn the backend. Returns { cmd, args, cwd }.
const buildSpawnTarget = () => {
  if (app.isPackaged) {
    // Packaged install: the bundled .mjs lives under extraResources alongside
    // node_modules for the externalized native modules. We invoke Electron's
    // own binary in node-mode (ELECTRON_RUN_AS_NODE=1) instead of shipping a
    // separate Node runtime — saves ~50 MB and pins the Node version to
    // whatever Electron uses.
    const bundled = path.join(process.resourcesPath, 'backend', 'server.mjs');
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
    CRUX_RUNTIME: 'local',
    CRUX_BACKEND_PORT: String(port),
    CRUX_HOSTED_URL: process.env.CRUX_HOSTED_URL
      || (app.isPackaged ? 'https://api.crux.org.in' : 'http://localhost:3000'),
    // CRUX_DATA_DIR is intentionally NOT overridden in dev — the backend's
    // built-in OS-default (%LOCALAPPDATA%\Crux on Windows) keeps existing
    // dev installs and their chat history intact. Packaged builds DO get
    // app.getPath('userData') so installer apps land in the platform-
    // conventional location.
    ...(app.isPackaged ? { CRUX_DATA_DIR: process.env.CRUX_DATA_DIR || app.getPath('userData') } : {}),
    // CRUX_OPENCODE_PATH is set in packaged installs only — points at the
    // platform-specific binary shipped via extraResources. In dev the backend
    // falls back to its PATH lookup (whatever the developer has installed
    // globally), which mirrors the pre-bundling behavior.
    ...(opencodePath ? { CRUX_OPENCODE_PATH: opencodePath } : {}),
    // ELECTRON_RUN_AS_NODE makes process.execPath behave like plain node.
    // Required when we spawn the bundled .mjs via the Electron binary in
    // packaged installs (so we can ship one runtime instead of bundling node).
    ...(target.runAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    // Live-Assist: absolute path to the bundled Silero VAD model. We resolve
    // it here because the backend runs as a child process and doesn't share
    // Electron's resourcesPath convention after bundling. One env var means
    // zero filesystem guessing inside the backend.
    ...(function () {
      const vadPath = resolveSileroVadPath();
      return vadPath ? { CRUX_SILERO_VAD_PATH: vadPath } : {};
    })(),
    // Carry the persisted JWT through to the bundle so it boots already
    // authenticated. Renderer's ensureLocalToken() will also POST it to
    // /api/internal/set-token post-boot, but this eliminates the pre-login
    // 401 window.
    ...(startupInitialJwt ? { CRUX_INITIAL_JWT: startupInitialJwt } : {}),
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
    // Enable opencode's EXA-powered web search tools. Opencode reads this
    // when it boots — the local backend forwards process.env when spawning
    // the opencode child, so setting it here is enough.
    OPENCODE_ENABLE_EXA: '1',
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

  proc.stdout.on('data', (chunk) => {
    if (isPackaged()) return;
    process.stdout.write(chunk);
    if (logStream) logStream.write(chunk);
  });
  proc.stderr.on('data', (chunk) => {
    if (isPackaged()) return;
    process.stderr.write(chunk);
    if (logStream) logStream.write(chunk);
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
      log(`backend exited (code=${code}, signal=${signal}) — shutdown requested, not restarting`);
      return;
    }
    const count = recordRestart();
    log(`backend exited unexpectedly (code=${code}, signal=${signal}). Restart attempt ${count}/${MAX_RESTARTS_PER_WINDOW} within ${RESTART_WINDOW_MS / 1000}s.`);
    if (count > MAX_RESTARTS_PER_WINDOW) {
      log('restart budget exceeded — giving up');
      onCrashFatal?.(new Error('Backend keeps crashing'));
      return;
    }
    const restarted = launchChild(port, target);
    child = restarted;
    attachSupervisor(restarted, port, target, onCrashFatal);
  });
};

let startupInitialJwt = null;
let startupEncryptionKey = null;
let startupOpencodeServerPassword = null;

/**
 * Spawn the backend, wait until /api/health is 200, and start supervising.
 * Returns the chosen port. Throws if the backend never becomes healthy.
 *
 * Options:
 *   - initialJwt              : persisted hosted-issued JWT (CRUX_INITIAL_JWT).
 *                               Backend boots already-authenticated so first paint's
 *                               API calls don't 401 before /api/internal/set-token.
 *   - encryptionKey           : per-install AES key (ENCRYPTION_KEY, 32-byte hex).
 *                               Replaces the global env var pattern; rotation invalidates
 *                               all previously-encrypted MCP tokens.
 *   - opencodeServerPassword  : per-install password for the spawned opencode
 *                               HTTP server. Both the local backend and opencode
 *                               child inherit the same value via process.env.
 *   - onCrashFatal            : called when restart budget is exhausted.
 */
export const startBackend = async ({ onCrashFatal, initialJwt, encryptionKey, opencodeServerPassword } = {}) => {
  ensureLogDir();
  chosenPort = await findFreePort();
  startupInitialJwt = initialJwt || null;
  startupEncryptionKey = encryptionKey || null;
  startupOpencodeServerPassword = opencodeServerPassword || null;
  log(`chosen port: ${chosenPort}${initialJwt ? ' (with initial JWT)' : ' (no initial JWT)'}${encryptionKey ? ' (with per-install ENCRYPTION_KEY)' : ' (no ENCRYPTION_KEY override)'}${opencodeServerPassword ? ' (with opencode pw)' : ''}`);

  const target = buildSpawnTarget();
  child = launchChild(chosenPort, target);
  attachSupervisor(child, chosenPort, target, onCrashFatal);

  await waitForHealth(chosenPort);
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
  if (logStream) {
    logStream.end();
    logStream = null;
  }
};
