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
const DEV_EXTENSION_ORIGIN = 'chrome-extension://hbdgbgagpkpjffpklnamcljpakneikee/';
const NATIVE_HOST_NAME = 'com.chromemcp.nativehost';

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

// Packaged builds (backend runs under Electron) register the host bundled next
// to server.cjs (esbuild.chrome-host.cjs); dev uses mcp-chrome-bridge's own CLI.
const PACKAGED_HOST_PATH = process.versions.electron
  ? path.join(PROJECT_ROOT, 'backend', IS_WINDOWS ? 'chrome-native-host.bat' : 'chrome-native-host.sh')
  : null;

const isAlreadyRegistered = (): boolean => {
  const manifestPath = getNativeHostManifestPath();
  if (!PACKAGED_HOST_PATH) return fs.existsSync(manifestPath);
  // A manifest from dev, an npm install or an older/moved Crux points elsewhere: rewrite it.
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8')).path === PACKAGED_HOST_PATH;
  } catch {
    return false;
  }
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

/** Write the Chrome manifest for the packaged host (plus the HKCU pointer on
 *  Windows), mirroring what mcp-chrome-bridge's `register` does for Chrome. */
const registerPackagedHost = (hostPath: string): Promise<void> => {
  const manifestPath = getNativeHostManifestPath();
  return new Promise((resolve) => {
    try {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify({
        name: NATIVE_HOST_NAME,
        description: 'Crux browser bridge',
        path: hostPath,
        type: 'stdio',
        allowed_origins: [DEV_EXTENSION_ORIGIN, STORE_EXTENSION_ORIGIN],
      }, null, 2));
    } catch (err) {
      log.error('Registration failed:', (err as Error)?.message);
      resolve();
      return;
    }
    const done = (error: Error | null) => {
      if (error) {
        log.error('Registration failed:', error.message);
      } else {
        hasRegisteredNativeHost = true;
        log.info(`Native messaging host registered (${manifestPath} -> ${hostPath})`);
      }
      resolve();
    };
    if (!IS_WINDOWS) return done(null);
    execFile('reg', ['add', `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'],
      { timeout: NATIVE_HOST_REGISTER_TIMEOUT_MS }, (error) => done(error));
  });
};

export const registerNativeHost = (): Promise<void> => {
  if (hasRegisteredNativeHost) return Promise.resolve();
  if (PACKAGED_HOST_PATH) {
    log.info('Registering native messaging host...');
    return registerPackagedHost(PACKAGED_HOST_PATH);
  }

  return new Promise((resolve) => {
    const chromeBridgeCliPath = path.resolve(PROJECT_ROOT, 'node_modules', 'mcp-chrome-bridge', 'dist', 'cli.js');

    log.info('Registering native messaging host...');

    // Dev only (backend under tsx): process.execPath is the developer's node, which the CLI records for run_host.sh.
    execFile(process.execPath, [chromeBridgeCliPath, 'register', '--detect'], { timeout: NATIVE_HOST_REGISTER_TIMEOUT_MS, env: childProcessEnv() }, (error, stdout, stderr) => {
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
