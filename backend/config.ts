// config.ts
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PORT = 3000;
export const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
export const PLATFORM = os.platform();
export const IS_WINDOWS = PLATFORM === 'win32';
export const OPENCODE_CMD = IS_WINDOWS ? 'opencode.cmd' : 'opencode';

// Multi-session port config
export const OPENCODE_BASE_PORT = 4000;
export const MAX_CONCURRENT_SESSIONS = 5;

// Chrome Browser MCP (mcp-chrome-bridge) configuration
export const CHROME_BRIDGE_PORT = 12306;

// Browser Extension agent — dedicated OpenCode instances for the Chrome extension sidepanel
export const AGENT_OPENCODE_BASE_PORT = 4100;
export const MAX_AGENT_SESSIONS = 3;  // Browser extension: 2 active + 1 buffer for rotation

export const CHROME_EXTENSION_RELEASES_URL = 'https://github.com/hangwin/mcp-chrome/releases';


// ============================================
// Platform-aware Crux data directory
// ============================================

/**
 * Returns the platform-specific Crux data directory:
 * - Windows: %LOCALAPPDATA%\Crux
 * - macOS: ~/Library/Application Support/Crux
 * - Linux: ~/.local/share/crux
 */
export const getCruxDataDir = (): string => {
  switch (PLATFORM) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localAppData, 'Crux');
    }
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
    default:
      // Linux and others
      return path.join(os.homedir(), '.local', 'share', 'crux');
  }
};

export const CRUX_DATA_DIR: string = getCruxDataDir();

// ============================================
// Per-User Data Directory (by username slug)
// ============================================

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
    customMcpsPath: path.join(userDir, 'custom-mcps.json'),
    customSkillsPath: path.join(userDir, 'custom-skills.json'),
    skillsStorePath: path.join(userDir, 'skills-store'),
    uploadsPath: path.join(userDir, 'uploads'),
    imageGeneratedPath: path.join(userDir, 'image_generated'),
    usagePath: path.join(userDir, 'usage.json'),
    totalUsagePath: path.join(userDir, 'total-usage.json'),
    registeredProjectsPath: path.join(userDir, 'registered-projects.json'),
    dailySummariesDir: path.join(userDir, 'daily-summaries'),
    profilesDir: path.join(userDir, 'profiles'),
    workstyleProfilePath: path.join(userDir, 'profiles', 'workstyle.md'),
    personalContentsProfilePath: path.join(userDir, 'profiles', 'personal-contents.md'),
    sandboxesDir: path.join(userDir, 'sandboxes'),
    channelsDir: path.join(userDir, 'channels'),
    whatsappAuthDir: path.join(userDir, 'channels', 'whatsapp-auth'),
    pairingStorePath: path.join(userDir, 'channels', 'pairing-store.json'),
    telegramConfigPath: path.join(userDir, 'channels', 'telegram-config.json'),
    telegramSessionPath: path.join(userDir, 'channels', 'telegram-session'),
  };
};
