// services/mcp/chromeBridge.ts

import { execFile } from 'child_process';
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

const NATIVE_HOST_FILE = `${NATIVE_HOST_NAME}.json`;

/** Where Chromium-family browsers look for our host manifest. Google Chrome always; the
 *  others only when their profile dir exists (installed). On Windows each browser gets its
 *  own manifest copy plus an HKCU pointer (Brave and Chrome Beta read Chrome's key). */
export const nativeHostTargets = (): Array<{ manifestPath: string; regKey?: string }> => {
  const home = os.homedir();
  if (IS_WINDOWS) {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [['Google\\Chrome', ''], ['Microsoft\\Edge', 'Microsoft\\Edge\\User Data'], ['Chromium', 'Chromium\\User Data']]
      .filter(([, profileDir]) => !profileDir || fs.existsSync(path.join(localAppData, profileDir)))
      .map(([key]) => ({
        manifestPath: path.join(appData, ...key.split('\\'), 'NativeMessagingHosts', NATIVE_HOST_FILE),
        regKey: `HKCU\\Software\\${key}\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
      }));
  }
  if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    return ['Google/Chrome', 'Google/Chrome Beta', 'Chromium', 'BraveSoftware/Brave-Browser', 'Microsoft Edge']
      .filter((dir, i) => i === 0 || fs.existsSync(path.join(support, dir)))
      .map((dir) => ({ manifestPath: path.join(support, dir, 'NativeMessagingHosts', NATIVE_HOST_FILE) }));
  }
  return [{ manifestPath: path.join(home, '.config', 'google-chrome', 'NativeMessagingHosts', NATIVE_HOST_FILE) }];
};

// Google Chrome's manifest: the one the dev CLI writes and ensureStoreOriginWhitelisted patches.
const getNativeHostManifestPath = (): string => nativeHostTargets()[0].manifestPath;

// Packaged builds (backend runs under Electron) register the host bundled next
// to server.cjs (esbuild.chrome-host.cjs); dev uses mcp-chrome-bridge's own CLI.
const PACKAGED_HOST_PATH = process.versions.electron
  ? path.join(PROJECT_ROOT, 'backend', IS_WINDOWS ? 'chrome-native-host.bat' : 'chrome-native-host.sh')
  : null;

const isAlreadyRegistered = (): boolean => {
  if (!PACKAGED_HOST_PATH) return fs.existsSync(getNativeHostManifestPath());
  // A manifest from dev, an npm install or an older/moved Crux points elsewhere (or a browser
  // was installed since): rewrite.
  return nativeHostTargets().every(({ manifestPath }) => {
    try { return JSON.parse(fs.readFileSync(manifestPath, 'utf8')).path === PACKAGED_HOST_PATH; } catch { return false; }
  });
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

/** Write the host manifest for every installed Chromium-family browser (plus the HKCU
 *  pointers on Windows), mirroring what mcp-chrome-bridge's `register` does for Chrome. */
export const registerPackagedHost = async (hostPath: string): Promise<void> => {
  let failed = false;
  for (const { manifestPath, regKey } of nativeHostTargets()) {
    try {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify({
        name: NATIVE_HOST_NAME,
        description: 'Crux browser bridge',
        path: hostPath,
        type: 'stdio',
        allowed_origins: [DEV_EXTENSION_ORIGIN, STORE_EXTENSION_ORIGIN],
      }, null, 2));
      if (regKey) {
        await new Promise<void>((resolve, reject) => execFile('reg', ['add', regKey, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'],
          { timeout: NATIVE_HOST_REGISTER_TIMEOUT_MS }, (error) => (error ? reject(error) : resolve())));
      }
      log.info(`Native messaging host registered (${manifestPath} -> ${hostPath})`);
    } catch (err) {
      failed = true;
      log.error(`Registration failed for ${manifestPath}:`, (err as Error)?.message);
    }
  }
  if (!failed) hasRegisteredNativeHost = true;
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

const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => execFile(file, args, { timeout: BRIDGE_KILL_TIMEOUT_MS, windowsHide: true }, (_e, stdout) => resolve(String(stdout ?? ''))));

const listenerPids = async (port: number): Promise<number[]> => {
  if (!IS_WINDOWS) return (await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])).split(/\s+/).map(Number).filter((n) => n > 0);
  const pids = (await run('netstat', ['-ano', '-p', 'TCP'])).split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[1]?.endsWith(`:${port}`) && cols[3] === 'LISTENING')
    .map((cols) => Number(cols[4]));
  return [...new Set(pids)].filter((n) => n > 0);
};

const commandLine = (pid: number): Promise<string> => IS_WINDOWS
  ? run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`])
  : run('ps', ['-o', 'command=', '-p', String(pid)]);

// The dev host runs mcp-chrome-bridge's dist; the packaged one runs chrome-native-host.cjs.
export const isBridgeCommand = (cmd: string): boolean => /mcp-chrome-bridge|chrome-native-host/.test(cmd);

/** Kill the bridge listening on the port, but never an unrelated program that holds it. */
export const killBridgeProcess = async (port: number = CHROME_BRIDGE_PORT): Promise<void> => {
  for (const pid of await listenerPids(port)) {
    if (!isBridgeCommand(await commandLine(pid))) {
      log.warn(`Port ${port} is held by another program (pid ${pid}), not the browser bridge - leaving it alone`);
      continue;
    }
    try {
      process.kill(pid, 'SIGKILL');
      log.info(`Killed bridge process on port ${port}`);
    } catch {
      log.debug(`Bridge process ${pid} already gone`);
    }
  }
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
  // Dev/test switch so a standalone backend leaves the owner's browsers and running bridge alone.
  // Packaged builds (under Electron) ignore it: the app needs its host registered.
  if (process.env.CRUX_SKIP_CHROME_BRIDGE === '1' && !process.versions.electron) {
    log.info('chrome bridge disabled (CRUX_SKIP_CHROME_BRIDGE)');
    return;
  }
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
