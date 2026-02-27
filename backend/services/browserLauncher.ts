// services/browserLauncher.ts
// Chrome lifecycle management — launches Chrome with CDP for browser-use MCP

import { exec, execSync, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { IS_WINDOWS, PLATFORM } from '../config.js';

/**
 * Find the Chrome (or Edge fallback) executable path.
 */
export const findChromePath = (): string | null => {
  if (IS_WINDOWS) {
    const candidates = [
      path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      // Edge fallback
      path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  if (PLATFORM === 'darwin') {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  // Linux
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/microsoft-edge',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
};

/**
 * Get the default user data directory for Chrome/Edge.
 */
export const getUserDataDir = (browser: 'chrome' | 'edge' = 'chrome'): string | null => {
  if (IS_WINDOWS) {
    const base = process.env.LOCALAPPDATA || '';
    const dir = browser === 'chrome'
      ? path.join(base, 'Google', 'Chrome', 'User Data')
      : path.join(base, 'Microsoft', 'Edge', 'User Data');
    return fs.existsSync(dir) ? dir : null;
  }

  if (PLATFORM === 'darwin') {
    const home = os.homedir();
    const dir = browser === 'chrome'
      ? path.join(home, 'Library', 'Application Support', 'Google', 'Chrome')
      : path.join(home, 'Library', 'Application Support', 'Microsoft Edge');
    return fs.existsSync(dir) ? dir : null;
  }

  // Linux
  const home = os.homedir();
  const dir = browser === 'chrome'
    ? path.join(home, '.config', 'google-chrome')
    : path.join(home, '.config', 'microsoft-edge');
  return fs.existsSync(dir) ? dir : null;
};

/**
 * Create a filesystem junction (Windows) or symlink (Unix) to the Chrome profile.
 * Chrome 136+ blocks CDP when using the default --user-data-dir path.
 * A junction/symlink at a different path bypasses this while preserving all logins/cookies.
 */
export const createProfileJunction = (originalPath: string): string => {
  const junctionPath = path.join(os.tmpdir(), 'opencode-chrome-profile');

  // If junction already exists, check if it points to the same target
  if (fs.existsSync(junctionPath)) {
    try {
      const target = fs.readlinkSync(junctionPath);
      if (target === originalPath) {
        console.log(`[BrowserLauncher] Reusing existing junction: ${junctionPath} -> ${originalPath}`);
        return junctionPath;
      }
      // Points to different target — remove and recreate
      fs.rmSync(junctionPath, { recursive: true });
    } catch {
      // Not a symlink/junction — remove it
      fs.rmSync(junctionPath, { recursive: true });
    }
  }

  if (IS_WINDOWS) {
    // Windows: use mklink /J for directory junction (no admin required)
    execSync(`mklink /J "${junctionPath}" "${originalPath}"`, { stdio: 'ignore' });
  } else {
    // Unix: symlink
    fs.symlinkSync(originalPath, junctionPath, 'dir');
  }

  console.log(`[BrowserLauncher] Created junction: ${junctionPath} -> ${originalPath}`);
  return junctionPath;
};

/**
 * Check if CDP is already available at the given port.
 */
const isCDPAvailable = async (port: number): Promise<boolean> => {
  try {
    const res = await fetch(`http://localhost:${port}/json/version`);
    return res.ok;
  } catch {
    return false;
  }
};

/**
 * Wait for CDP to become available, polling at intervals.
 */
const waitForCDP = async (port: number, timeoutMs = 10000, intervalMs = 500): Promise<boolean> => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isCDPAvailable(port)) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
};

/**
 * Close running Chrome instances gracefully.
 */
const closeRunningChrome = (chromePath: string): Promise<void> => {
  return new Promise((resolve) => {
    const exeName = path.basename(chromePath).toLowerCase();
    const cmd = IS_WINDOWS
      ? `taskkill /IM "${exeName}" /F`
      : `pkill -TERM -f "${exeName}"`;

    exec(cmd, () => {
      // Give Chrome time to save session data
      setTimeout(resolve, 2000);
    });
  });
};

// Track the browser process we launched
let trackedBrowserProcess: ChildProcess | null = null;

/**
 * Launch Chrome with --remote-debugging-port for CDP access.
 * Returns the ChildProcess if we launched Chrome, or null if CDP was already available.
 */
export const launchBrowserWithCDP = async (port: number): Promise<ChildProcess | null> => {
  // 1. Check if CDP already available (user already has Chrome with debugging open)
  if (await isCDPAvailable(port)) {
    console.log(`[BrowserLauncher] CDP already available on port ${port}, reusing`);
    return null;
  }

  // 2. Find Chrome
  const chromePath = findChromePath();
  if (!chromePath) {
    throw new Error('Chrome or Edge not found. Please install Google Chrome.');
  }

  const isEdge = chromePath.toLowerCase().includes('edge');
  const browserType: 'chrome' | 'edge' = isEdge ? 'edge' : 'chrome';

  console.log(`[BrowserLauncher] Found browser: ${chromePath}`);

  // 3. Close running Chrome gracefully
  console.log(`[BrowserLauncher] Closing running ${browserType} instances...`);
  await closeRunningChrome(chromePath);

  // 4. Get user data dir and create junction
  const userDataDir = getUserDataDir(browserType);
  let userDataArg: string;

  if (userDataDir) {
    userDataArg = createProfileJunction(userDataDir);
    console.log(`[BrowserLauncher] Using profile junction: ${userDataArg}`);
  } else {
    // No existing profile found — let Chrome create a fresh one in temp
    userDataArg = path.join(os.tmpdir(), 'opencode-chrome-profile-fresh');
    console.log(`[BrowserLauncher] No existing profile found, using: ${userDataArg}`);
  }

  // 5. Launch Chrome with CDP
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataArg}`,
    '--restore-last-session',
    '--no-first-run',
  ];

  console.log(`[BrowserLauncher] Launching: ${chromePath} ${args.join(' ')}`);
  const proc = spawn(chromePath, args, {
    detached: true,
    stdio: 'ignore',
  });
  proc.unref();

  trackedBrowserProcess = proc;

  // 6. Wait for CDP to be ready
  const ready = await waitForCDP(port);
  if (!ready) {
    throw new Error(`Chrome launched but CDP not available on port ${port} after 10s`);
  }

  console.log(`[BrowserLauncher] Chrome ready with CDP on port ${port}`);
  return proc;
};

/**
 * Close the browser process we launched (if any).
 */
export const closeBrowser = async (): Promise<void> => {
  if (trackedBrowserProcess) {
    try {
      trackedBrowserProcess.kill();
    } catch {
      // Already dead
    }
    trackedBrowserProcess = null;
    console.log('[BrowserLauncher] Closed tracked browser process');
  }
};
