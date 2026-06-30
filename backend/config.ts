// config.ts
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { getCruxDataDir as resolveCruxDataDir } from './utils/cruxDataDir.js';

export const PORT = Number(process.env.PORT) || 3000;
// Where browser-facing auth pages live. Production defaults to the backend
// itself (api.crux.org.in), which now serves the universal /auth/callback
// success/error page (routes/authCallbackPage.ts). Discord/GitHub/Notion/
// Telegram/email-verify all redirect to FRONTEND_URL/auth/callback so users
// land on a real branded page on api.crux.org.in without needing a separate
// frontend deploy. Override with FRONTEND_URL env var anywhere.
export const FRONTEND_URL = process.env.FRONTEND_URL
  || (process.env.NODE_ENV === 'production' ? 'https://api.crux.org.in' : 'http://localhost:5173');
export const PLATFORM = os.platform();
export const IS_WINDOWS = PLATFORM === 'win32';

// Resolves the `opencode` binary the session manager spawns.
// Resolution order:
//   1. CRUX_OPENCODE_PATH env var — Electron's backend-spawner sets this in
//      packaged installs to point at the platform-specific binary shipped via
//      extraResources (resources/opencode/<platform>-<arch>/opencode[.exe]).
//      Letting the parent process resolve the path keeps the backend
//      runtime-agnostic (no Electron-specific code here).
//   2. Local/desktop dev (CRUX_RUNTIME=local): the bundled fork binary under
//      resources/opencode — so dev runs the EXACT version the installer ships
//      instead of whatever opencode happens to be on the developer's PATH (a
//      Homebrew opencode is the upstream build, not our anomalyco fork). Scoped
//      to local so the hosted server keeps its own PATH-installed opencode.
//   3. PATH lookup — used by hosted deployments with opencode installed globally.
//   4. Bundled binary fallback — when PATH has no opencode (e.g. a dev server
//      started without CRUX_RUNTIME=local), use the shipped fork instead of
//      returning a bare `opencode` name that spawns and dies async with code
//      127 ("command not found"), surfacing only as "Failed to initialize AI
//      session" with no hint at the real cause.
const bundledOpencodePath = (): string => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const binaryName = IS_WINDOWS ? 'opencode.exe' : 'opencode';
  return path.join(here, '..', 'resources', 'opencode', `${PLATFORM}-${process.arch}`, binaryName);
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
  // Explicit override always wins (Docker prod sets CRUX_OPENCODE_PATH=/opt/opencode/opencode).
  const explicit = process.env.CRUX_OPENCODE_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;

  // Prefer our version-pinned bundled binary over whatever opencode is on the
  // user's PATH — in EVERY runtime, not just local. Crux must run its own pinned
  // opencode (currently 1.17.11); a stale/newer global install must never win.
  const bundled = bundledOpencodePath();
  if (fs.existsSync(bundled)) return bundled;

  // No bundled binary for this platform (e.g. Linux dev outside Docker) — fall
  // back to PATH, then the bare name.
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
// CRUX_OPENCODE_BASE_PORT override: two local backends on ONE machine (dev
// testing the cloud device alongside the Electron desktop) must not share an
// opencode port pool — the zombie-port sweeper of one instance would kill the
// other's live opencode processes. Production never needs this (the cloud
// device runs on its own machine/container).
export const OPENCODE_BASE_PORT = Number(process.env.CRUX_OPENCODE_BASE_PORT) || 4000;
export const MAX_CONCURRENT_SESSIONS = 5;

// Chrome Browser MCP (mcp-chrome-bridge) configuration
export const CHROME_BRIDGE_PORT = 12306;

// Crux browser extension IDs allowed to call /agent/* and the hosted pairing
// routes. The ID is pinned by the `key` field in Crux-Browser-MCP/manifest.json,
// so a single value covers both local unpacked installs and the Chrome Web
// Store build. Anything else hitting our CORS check from `chrome-extension://`
// is some other extension and gets rejected.
export const ALLOWED_EXTENSION_IDS: ReadonlySet<string> = new Set([
  'hbdgbgagpkpjffpklnamcljpakneikee',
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
    telegramConfigPath: path.join(userDir, 'channels', 'telegram-config.json'),
    telegramSessionPath: path.join(userDir, 'channels', 'telegram-session'),
    discordConfigPath: path.join(userDir, 'channels', 'discord-config.json'),
    browserAgentDir: path.join(userDir, 'browser-agent'),
    liveAssistPrefsPath: path.join(userDir, 'live-assist.json'),
  };
};
