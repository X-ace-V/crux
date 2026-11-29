// config.ts
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { getCruxDataDir as resolveCruxDataDir } from './utils/cruxDataDir.js';

export const PORT = Number(process.env.PORT) || 3000;
export const PLATFORM = os.platform();
export const IS_WINDOWS = PLATFORM === 'win32';

// Resolves the `opencode` binary the session manager spawns.
// Resolution order:
//   1. CRUX_OPENCODE_PATH env var — Electron's backend-spawner sets this in
//      packaged installs to point at the platform-specific binary shipped via
//      extraResources (resources/opencode/<platform>-<arch>/opencode[.exe]).
//      Letting the parent process resolve the path keeps the backend
//      runtime-agnostic (no Electron-specific code here).
//   2. The bundled fork binary under resources/opencode, so dev runs the EXACT
//      version the installer ships instead of whatever opencode is on PATH.
//   3. PATH lookup, then the bare name (no bundled binary for this platform).
// Checked from backend/ (tsx dev) and backend/dist-local/ (standalone bundle run).
const bundledOpencodePaths = (): string[] => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const rel = path.join('resources', 'opencode', `${PLATFORM}-${process.arch}`, IS_WINDOWS ? 'opencode.exe' : 'opencode');
  return [path.join(here, '..', rel), path.join(here, '..', '..', rel)];
};

// `command -v`/`where` is the only reliable SYNC probe for PATH resolvability;
// spawn() itself reports a missing binary only async (code 127), which is the
// exact silent breakage this guards against.
const isOpencodeOnPath = (): boolean => {
  try {
    execSync(IS_WINDOWS ? 'where opencode' : 'command -v opencode', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const resolveOpencodeCmd = (): string => {
  // Explicit override always wins.
  const explicit = process.env.CRUX_OPENCODE_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;
  if (explicit) console.warn(`[config] CRUX_OPENCODE_PATH=${explicit} does not exist; falling back to the bundled/PATH opencode.`);

  // Prefer our version-pinned bundled binary over whatever opencode is on the
  // user's PATH. Crux must run its own pinned
  // opencode (scripts/download-opencode.cjs); a stale/newer global install must never win.
  const bundled = bundledOpencodePaths().find(p => fs.existsSync(p));
  if (bundled) return bundled;

  // No bundled binary for this platform — fall back to PATH, then the bare name.
  if (isOpencodeOnPath()) return IS_WINDOWS ? 'opencode.cmd' : 'opencode';
  return IS_WINDOWS ? 'opencode.cmd' : 'opencode';
};
export const OPENCODE_CMD = resolveOpencodeCmd();

// Resolved binary's reported version, for the startup banner — confirms which
// opencode actually runs (bundled vs PATH) independent of what's installed globally.
export const getOpencodeVersion = (): string => {
  try {
    return execSync(`"${OPENCODE_CMD}" --version`, { encoding: 'utf8', timeout: 5000 }).trim() || 'unknown';
  } catch (err) {
    return `unknown (${(err as Error).message})`;
  }
};

// Multi-session port config.
// CRUX_OPENCODE_BASE_PORT override: two backends on ONE machine (e.g. a test
// backend next to the desktop app) must not share an opencode port pool — the
// zombie-port sweeper of one instance would kill the other's opencode processes.
export const OPENCODE_BASE_PORT = Number(process.env.CRUX_OPENCODE_BASE_PORT) || 4000;
export const MAX_CONCURRENT_SESSIONS = 5;

// Chrome Browser MCP (mcp-chrome-bridge) configuration
export const CHROME_BRIDGE_PORT = 12306;

// Crux browser extension IDs allowed to call the local backend (CORS + pairing claim).
// Unpacked installs get the ID pinned by the `key` field in Crux-Browser-MCP/manifest.json
// (the same ID mcp-chrome-bridge whitelists for native messaging); the Chrome Web Store
// assigns its own (see STORE_EXTENSION_ID in services/mcp/chromeBridge.ts). Any other
// `chrome-extension://` origin is some other extension and gets rejected.
export const ALLOWED_EXTENSION_IDS: ReadonlySet<string> = new Set([
  'hbdgbgagpkpjffpklnamcljpakneikee',
  'nlgckbknbgckjeoddmdojejjabmbfedk',
]);

export const isAllowedExtensionOrigin = (origin: string): boolean => {
  if (!origin.startsWith('chrome-extension://')) return false;
  const id = origin.slice('chrome-extension://'.length).replace(/\/$/, '');
  return ALLOWED_EXTENSION_IDS.has(id);
};

// Browser Extension agent — dedicated OpenCode instances for the Chrome extension sidepanel.
// Env-overridable for the same one-machine dev coexistence reason as above.
export const AGENT_OPENCODE_BASE_PORT = Number(process.env.CRUX_AGENT_OPENCODE_BASE_PORT) || 4100;
export const MAX_AGENT_SESSIONS = 3;  // Browser extension: 2 active + 1 buffer for rotation

export const CHROME_EXTENSION_RELEASES_URL = 'https://github.com/hangwin/mcp-chrome/releases';


// ── Data Paths ──
export const getCruxDataDir = (): string => resolveCruxDataDir();

export const CRUX_DATA_DIR: string = getCruxDataDir();

// ── User Data Paths ──

/**
 * Returns the per-user data directory: Crux/{username}/
 */
export const getUserDataDir = (username: string): string => {
  return path.join(CRUX_DATA_DIR, username);
};

/**
 * Returns all per-user file paths.
 */
export const getUserPaths = (username: string) => {
  const userDir = getUserDataDir(username);
  return {
    userDir,
    sqlitePath: path.join(userDir, 'crux.db'),
    modelsPath: path.join(userDir, 'models.json'),
    localEndpointsPath: path.join(userDir, 'local-endpoints.json'),
    customMcpsPath: path.join(userDir, 'custom-mcps.json'),
    customPluginsPath: path.join(userDir, 'custom-plugins.json'),
    customPluginsStorePath: path.join(userDir, 'custom-plugins-store'),
    customSkillsPath: path.join(userDir, 'custom-skills.json'),
    skillsStorePath: path.join(userDir, 'skills-store'),
    uploadsPath: path.join(userDir, 'uploads'),
    imageGeneratedPath: path.join(userDir, 'image_generated'),
    usagePath: path.join(userDir, 'usage.json'),
    totalUsagePath: path.join(userDir, 'total-usage.json'),
    liveAssistTotalUsagePath: path.join(userDir, 'total-usage-live-assist.json'),
    registeredProjectsPath: path.join(userDir, 'registered-projects.json'),
    sandboxesDir: path.join(userDir, 'sandboxes'),
    channelsDir: path.join(userDir, 'channels'),
    whatsappAuthDir: path.join(userDir, 'channels', 'whatsapp-auth'),
    pairingStorePath: path.join(userDir, 'channels', 'pairing-store.json'),
    browserAgentDir: path.join(userDir, 'browser-agent'),
    liveAssistPrefsPath: path.join(userDir, 'live-assist.json'),
  };
};
