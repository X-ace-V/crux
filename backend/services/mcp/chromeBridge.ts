// services/mcp/chromeBridge.ts

import { execFile, exec } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { IS_WINDOWS, CHROME_BRIDGE_PORT } from '../../config.js';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT, childProcessEnv } from '../../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = createLogger('CHROME');

const BRIDGE_HEALTH_TIMEOUT_MS = 3000;
const NATIVE_HOST_REGISTER_TIMEOUT_MS = 15000;
const BRIDGE_KILL_TIMEOUT_MS = 5000;
const DEFAULT_BRIDGE_WAIT_TIMEOUT_MS = 15000;
const DEFAULT_BRIDGE_WAIT_INTERVAL_MS = 500;

// The Chrome Web Store assigns its own extension ID, distinct from the unpacked
// dev ID that mcp-chrome-bridge bakes into the native host's allowed_origins
// (hbdgbgagpkpjffpklnamcljpakneikee). Native messaging only accepts connections
// from IDs listed in that manifest, so after the bridge registers we append the
// published store ID. Both IDs stay whitelisted → dev (load-unpacked) and store
// installs can both reach the bridge.
const STORE_EXTENSION_ID = 'nlgckbknbgckjeoddmdojejjabmbfedk';
const STORE_EXTENSION_ORIGIN = `chrome-extension://${STORE_EXTENSION_ID}/`;

// ── Helpers ──

const getNativeHostManifestPath = (): string => {
  const homeDirectory = os.homedir();
  if (IS_WINDOWS) {
    // mcp-chrome-bridge writes per-user manifests under %APPDATA% (it also adds
    // an HKCU registry pointer there) — the JSON file's existence is enough to
    // skip re-registration. Mirrors browser-config.js in the bridge package.
    const appData = process.env.APPDATA || path.join(homeDirectory, 'AppData', 'Roaming');
    return path.join(appData, 'Google', 'Chrome', 'NativeMessagingHosts', 'com.chromemcp.nativehost.json');
  }
  if (process.platform === 'darwin') {
    return path.join(homeDirectory, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts', 'com.chromemcp.nativehost.json');
  }
  return path.join(homeDirectory, '.config', 'google-chrome', 'NativeMessagingHosts', 'com.chromemcp.nativehost.json');
};

const isAlreadyRegistered = (): boolean => {
  const manifestPath = getNativeHostManifestPath();
  if (!manifestPath) return false;
  return fs.existsSync(manifestPath);
};

const isHealthyBridgeStatus = (statusCode: number): boolean => {
  return statusCode === 200 || statusCode === 404;
};

let hasRegisteredNativeHost = isAlreadyRegistered();

/** Append the published store extension's origin to the native host's
 *  allowed_origins. mcp-chrome-bridge only whitelists the unpacked dev ID, so
 *  without this the Web Store build can't open a native-messaging port and
 *  browser control silently fails. Idempotent (skips if already present) and
 *  non-fatal — runs every boot so existing users who registered before this
 *  change get patched too. */
const ensureStoreOriginWhitelisted = (): void => {
  const manifestPath = getNativeHostManifestPath();
  try {
    if (!fs.existsSync(manifestPath)) return;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { allowed_origins?: unknown };
    const origins = Array.isArray(manifest.allowed_origins) ? (manifest.allowed_origins as string[]) : [];
    if (origins.includes(STORE_EXTENSION_ORIGIN)) return;
    origins.push(STORE_EXTENSION_ORIGIN);
    manifest.allowed_origins = origins;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    log.info('Added store extension origin to native host allowed_origins');
  } catch (err) {
    log.warn('Could not patch native host allowed_origins:', (err as Error)?.message);
  }
};

// ── Public API ──

export const isBridgeAlive = async (): Promise<boolean> => {
  try {
    const response = await axios.get(`http://127.0.0.1:${CHROME_BRIDGE_PORT}/health`, {
      timeout: BRIDGE_HEALTH_TIMEOUT_MS,
      validateStatus: () => true,
    });
    return isHealthyBridgeStatus(response.status);
  } catch {
    return false;
  }
};

export const checkBridgeHealth = async (): Promise<{
  bridgeRunning: boolean;
  extensionConnected: boolean;
}> => {
  const bridgeIsRunning = await isBridgeAlive();
  if (!bridgeIsRunning) {
    return { bridgeRunning: false, extensionConnected: false };
  }

  return { bridgeRunning: true, extensionConnected: true };
};

/** Resolve the node executable used to run mcp-chrome-bridge's register CLI.
 *  Packaged Electron installs do not ship a system `node`, so falling back to
 *  PATH lookup fails silently with ENOENT and the user ends up without a
 *  native host registered. Detect Electron and re-use its own runtime via the
 *  ELECTRON_RUN_AS_NODE flag — process.execPath is the Electron binary in that
 *  case, and the flag tells it to behave as plain Node. */
const resolveNodeExecutable = (): { command: string; env: NodeJS.ProcessEnv } => {
  const env = childProcessEnv();
  if (process.versions.electron) {
    env.ELECTRON_RUN_AS_NODE = '1';
    return { command: process.execPath, env };
  }
  return { command: 'node', env };
};

export const registerNativeHost = (): Promise<void> => {
  if (hasRegisteredNativeHost) return Promise.resolve();

  return new Promise((resolve) => {
    const chromeBridgeCliPath = path.resolve(PROJECT_ROOT, 'node_modules', 'mcp-chrome-bridge', 'dist', 'cli.js');
    const { command, env } = resolveNodeExecutable();

    log.info('Registering native messaging host...');

    execFile(command, [chromeBridgeCliPath, 'register', '--detect'], { timeout: NATIVE_HOST_REGISTER_TIMEOUT_MS, env }, (error, stdout, stderr) => {
      if (stdout) log.debug(stdout.replace(/\x1b\[[0-9;]*m/g, '').trim());
      if (stderr) log.warn(stderr.trim());

      if (error) {
        log.error('Registration failed:', error?.message);
        resolve();
        return;
      }

      hasRegisteredNativeHost = true;
      log.info('Native messaging host registered');
      resolve();
    });
  });
};

export const killBridgeProcess = (): Promise<void> => {
  return new Promise((resolve) => {
    const killCommand = IS_WINDOWS
      ? `for /f "tokens=5" %a in ('netstat -ano ^| findstr :${CHROME_BRIDGE_PORT} ^| findstr LISTENING') do taskkill /PID %a /F`
      : `lsof -ti:${CHROME_BRIDGE_PORT} -sTCP:LISTEN | xargs kill -9`;

    exec(killCommand, { timeout: BRIDGE_KILL_TIMEOUT_MS, shell: IS_WINDOWS ? 'cmd.exe' : '/bin/sh' }, (error) => {
      if (error) {
        log.debug(`No process to kill on port ${CHROME_BRIDGE_PORT} (or already dead)`);
      } else {
        log.info(`Killed bridge process on port ${CHROME_BRIDGE_PORT}`);
      }
      resolve();
    });
  });
};

export const waitForBridge = async (
  timeoutMs = DEFAULT_BRIDGE_WAIT_TIMEOUT_MS,
  intervalMs = DEFAULT_BRIDGE_WAIT_INTERVAL_MS,
): Promise<boolean> => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isBridgeAlive()) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
};

export const startChromeBridge = async (): Promise<void> => {
  await registerNativeHost();
  // Runs whether or not we just registered — patches both fresh manifests and
  // ones written by older builds that predate the store extension ID.
  ensureStoreOriginWhitelisted();

  // The native host's MCP HTTP server runs as a singleton transport: only one
  // client can hold an initialized MCP session at a time. When the previous
  // Crux process exited without cleanly closing its session, the leftover
  // bridge process keeps listening on :12306 and refuses every new initialize
  // with "Already connected to a transport". Health probes still succeed, so
  // isBridgeAlive returns true and downstream connect attempts skip the kill.
  //
  // Cheapest reliable cleanup: nuke the bridge process at backend boot. The
  // extension's background.js auto-reconnects via chrome.runtime.connectNative
  // (see NATIVE_AUTO_CONNECT_ENABLED), so Chrome respawns a fresh bridge with
  // an empty transport the next time the extension reaches out. Surface-level
  // cost is ~1s of extra startup; correctness gain is full browser-tools
  // availability on every new Crux session.
  const alive = await isBridgeAlive();
  if (alive) {
    log.info('Stale bridge detected on boot - killing so Chrome can respawn it fresh');
    await killBridgeProcess();
  }
};

export const stopChromeBridge = async (): Promise<void> => {
  log.debug('Stop requested (no-op - Chrome manages the bridge process)');
};
