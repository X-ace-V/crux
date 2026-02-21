// browser-launcher.ts
// Launch Chrome with CDP enabled and persistent user profile
// This allows reusing the user's logged-in sessions

import { spawn, type ChildProcess } from 'child_process';
import { existsSync, mkdirSync, unlinkSync, readdirSync } from 'fs';
import { join } from 'path';
import os from 'os';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const DEFAULT_CDP_PORT = 9222;

export interface LaunchOptions {
  cdpPort?: number;
  profileDir?: string;
  headless?: boolean;
}

let browserProcess: ChildProcess | null = null;

// ---------------------------------------------------------------------------
// Platform-specific paths
// ---------------------------------------------------------------------------

function getDefaultProfileDir(): string {
  const platform = os.platform();
  const home = os.homedir();

  if (platform === 'win32') {
    return join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'OpenWork', 'browser-profile');
  } else if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'OpenWork', 'browser-profile');
  }
  return join(home, '.openwork', 'browser-profile');
}

function getChromePath(): string {
  const platform = os.platform();

  if (platform === 'win32') {
    const paths = [
      join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    const found = paths.find((p) => existsSync(p));
    if (found) return found;
    return 'chrome'; // Fallback to PATH
  } else if (platform === 'darwin') {
    const macPaths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
    const found = macPaths.find((p) => existsSync(p));
    if (found) return found;
    return 'google-chrome';
  }

  // Linux
  const linuxPaths = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = linuxPaths.find((p) => existsSync(p));
  if (found) return found;
  return 'google-chrome';
}

// ---------------------------------------------------------------------------
// Lock file cleanup
// ---------------------------------------------------------------------------

function cleanupStaleLockFiles(profileDir: string): void {
  const lockFiles = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];

  for (const lockFile of lockFiles) {
    const lockPath = join(profileDir, lockFile);
    try {
      if (existsSync(lockPath)) {
        unlinkSync(lockPath);
        console.log(`[browser-launcher] Removed stale lock file: ${lockFile}`);
      }
    } catch (err) {
      console.warn(`[browser-launcher] Could not remove ${lockFile}:`, err);
    }
  }
}

// ---------------------------------------------------------------------------
// Browser Launch
// ---------------------------------------------------------------------------

export async function launchBrowserWithCDP(options: LaunchOptions = {}): Promise<string> {
  const cdpPort = options.cdpPort || DEFAULT_CDP_PORT;
  const profileDir = options.profileDir || getDefaultProfileDir();
  const headless = options.headless ?? false;

  // Ensure profile directory exists
  mkdirSync(profileDir, { recursive: true });

  // Clean stale lock files (from previous crashes)
  cleanupStaleLockFiles(profileDir);

  const chromePath = getChromePath();
  console.log(`[browser-launcher] Using Chrome at: ${chromePath}`);
  console.log(`[browser-launcher] Profile directory: ${profileDir}`);

  const args = [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--disable-blink-features=AutomationControlled', // Anti-detection
    '--no-first-run',
    '--no-default-browser-check',
  ];

  if (headless) {
    args.push('--headless=new');
  }

  // Launch Chrome
  browserProcess = spawn(chromePath, args, {
    detached: true,
    stdio: 'ignore',
  });

  browserProcess.unref();

  // Wait for CDP to be ready
  const cdpEndpoint = `http://localhost:${cdpPort}`;
  await waitForCDP(cdpEndpoint);

  console.log(`[browser-launcher] Browser ready at ${cdpEndpoint}`);
  return cdpEndpoint;
}

async function waitForCDP(endpoint: string, maxRetries = 30, delayMs = 500): Promise<void> {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await fetch(`${endpoint}/json/version`);
      if (res.ok) {
        return;
      }
    } catch {
      // CDP not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error(`CDP endpoint ${endpoint} not ready after ${maxRetries * delayMs}ms`);
}

// ---------------------------------------------------------------------------
// Browser Shutdown
// ---------------------------------------------------------------------------

export async function stopBrowser(): Promise<void> {
  if (browserProcess) {
    try {
      if (os.platform() === 'win32') {
        // On Windows, use taskkill to kill the process tree
        spawn('taskkill', ['/F', '/T', '/PID', browserProcess.pid!.toString()], {
          shell: true,
          stdio: 'ignore',
        });
      } else {
        process.kill(-browserProcess.pid!); // Kill process group
      }
    } catch {
      // Process may already be dead
    }
    browserProcess = null;
  }
}

// ---------------------------------------------------------------------------
// Check if browser is running
// ---------------------------------------------------------------------------

export async function isBrowserRunning(cdpPort = DEFAULT_CDP_PORT): Promise<boolean> {
  try {
    const res = await fetch(`http://localhost:${cdpPort}/json/version`);
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Ensure browser is running (launch if not)
// ---------------------------------------------------------------------------

export async function ensureBrowserRunning(options: LaunchOptions = {}): Promise<string> {
  const cdpPort = options.cdpPort || DEFAULT_CDP_PORT;
  const cdpEndpoint = `http://localhost:${cdpPort}`;

  if (await isBrowserRunning(cdpPort)) {
    console.log(`[browser-launcher] Browser already running at ${cdpEndpoint}`);
    return cdpEndpoint;
  }

  return launchBrowserWithCDP(options);
}
