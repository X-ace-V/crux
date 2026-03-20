// services/chromeBridge.ts
// Chrome MCP bridge — the bridge is a Chrome Native Messaging Host.
// Chrome spawns it automatically when the extension connects.
// Our job: (1) register the native host manifest, (2) check if it's alive.

import { execFile, exec } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { IS_WINDOWS, CHROME_BRIDGE_PORT } from '../../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const getNativeHostManifestPath = (): string => {
  const home = os.homedir();
  if (IS_WINDOWS) {
    return ''; // Windows uses registry, not a manifest file
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts', 'com.chromemcp.nativehost.json');
  }
  return path.join(home, '.config', 'google-chrome', 'NativeMessagingHosts', 'com.chromemcp.nativehost.json');
};

const isAlreadyRegistered = (): boolean => {
  const manifestPath = getNativeHostManifestPath();
  if (!manifestPath) return false;
  return fs.existsSync(manifestPath);
};

let registered = isAlreadyRegistered();

/**
 * Quick check if the bridge HTTP server responds on port 12306.
 * The server is started by the Chrome extension via native messaging —
 * if it's alive, the extension is installed and active.
 */
export const isBridgeAlive = async (): Promise<boolean> => {
  try {
    const res = await axios.get(`http://127.0.0.1:${CHROME_BRIDGE_PORT}/health`, {
      timeout: 3000,
      validateStatus: () => true,
    });
    return res.status === 200 || res.status === 404; // 404 means server is up but route may differ
  } catch {
    return false;
  }
};

/**
 * Check bridge health: is the bridge running and is the Chrome extension connected?
 * Since the bridge is only running when the extension started it, if it's alive
 * then the extension is connected.
 */
export const checkBridgeHealth = async (): Promise<{
  bridgeRunning: boolean;
  extensionConnected: boolean;
}> => {
  const alive = await isBridgeAlive();
  if (!alive) {
    return { bridgeRunning: false, extensionConnected: false };
  }

  // Bridge is alive — it only runs when Chrome extension starts it,
  // so extension must be connected
  return { bridgeRunning: true, extensionConnected: true };
};

/**
 * Register the native messaging host manifest so Chrome knows how to spawn the bridge.
 * This is idempotent — safe to call multiple times.
 */
export const registerNativeHost = (): Promise<void> => {
  if (registered) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cliPath = path.resolve(__dirname, '..', '..', 'node_modules', 'mcp-chrome-bridge', 'dist', 'cli.js');

    console.log('[ChromeBridge] Registering native messaging host...');

    execFile('node', [cliPath, 'register', '--detect'], { timeout: 15000 }, (err, stdout, stderr) => {
      if (stdout) console.log('[ChromeBridge]', stdout.replace(/\x1b\[[0-9;]*m/g, '').trim());
      if (stderr) console.warn('[ChromeBridge:err]', stderr.trim());

      if (err) {
        console.error('[ChromeBridge] Registration failed:', err?.message);
        // Don't reject — registration failure is non-fatal (might already be registered)
        resolve();
        return;
      }

      registered = true;
      console.log('[ChromeBridge] Native messaging host registered');
      resolve();
    });
  });
};

/**
 * Kill the bridge process listening on CHROME_BRIDGE_PORT.
 * The bridge's MCP Server singleton only supports one transport at a time
 * and has no way to reset it. Killing the process forces Chrome to respawn
 * it (via native messaging) with a clean slate.
 */
export const killBridgeProcess = (): Promise<void> => {
  return new Promise((resolve) => {
    const cmd = IS_WINDOWS
      ? `for /f "tokens=5" %a in ('netstat -ano ^| findstr :${CHROME_BRIDGE_PORT} ^| findstr LISTENING') do taskkill /PID %a /F`
      : `lsof -ti:${CHROME_BRIDGE_PORT} -sTCP:LISTEN | xargs kill -9`;

    exec(cmd, { timeout: 5000, shell: IS_WINDOWS ? 'cmd.exe' : '/bin/sh' }, (err) => {
      if (err) {
        console.log(`[ChromeBridge] No process to kill on port ${CHROME_BRIDGE_PORT} (or already dead)`);
      } else {
        console.log(`[ChromeBridge] Killed bridge process on port ${CHROME_BRIDGE_PORT}`);
      }
      resolve();
    });
  });
};

/**
 * Wait for the bridge HTTP server to come back up after a restart.
 * The Chrome extension will respawn it via native messaging.
 */
export const waitForBridge = async (timeoutMs = 15000, intervalMs = 500): Promise<boolean> => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isBridgeAlive()) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
};

/**
 * "Start" the chrome bridge — registers the native host and checks if alive.
 * We don't actually spawn anything; Chrome does that via the extension.
 */
export const startChromeBridge = async (): Promise<void> => {
  await registerNativeHost();
};

/**
 * "Stop" the chrome bridge — no-op since we don't own the process.
 * Chrome manages the native messaging host lifecycle.
 */
export const stopChromeBridge = async (): Promise<void> => {
  console.log('[ChromeBridge] Stop requested (no-op — Chrome manages the bridge process)');
};
