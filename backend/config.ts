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
export const MAX_CONCURRENT_SESSIONS = 10;

// Chrome Browser MCP (mcp-chrome-bridge) configuration
export const CHROME_BRIDGE_PORT = 12306;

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

// Derived paths from CRUX_DATA_DIR
export const SQLITE_PATH = path.join(CRUX_DATA_DIR, 'crux.db');
export const MODELS_PATH = path.join(CRUX_DATA_DIR, 'models.json');
export const CONNECTORS_PATH = path.join(CRUX_DATA_DIR, 'connectors.json');
export const CUSTOM_MCPS_PATH = path.join(CRUX_DATA_DIR, 'custom-mcps.json');
export const CUSTOM_SKILLS_PATH = path.join(CRUX_DATA_DIR, 'custom-skills.json');
export const SKILLS_STORE_PATH = path.join(CRUX_DATA_DIR, 'skills-store');
export const UPLOADS_PATH = path.join(CRUX_DATA_DIR, 'uploads');
export const USAGE_PATH = path.join(CRUX_DATA_DIR, 'usage.json');
export const TOTAL_USAGE_PATH = path.join(CRUX_DATA_DIR, 'total-usage.json');
export const REGISTERED_PROJECTS_PATH = path.join(CRUX_DATA_DIR, 'registered-projects.json');
export const DAILY_SUMMARIES_DIR = path.join(CRUX_DATA_DIR, 'daily-summaries');
export const LEGACY_PERSONALIZED_PROFILE_PATH = path.join(CRUX_DATA_DIR, 'personalized.md');
export const PROFILES_DIR = path.join(CRUX_DATA_DIR, 'profiles');
export const WORKSTYLE_PROFILE_PATH = path.join(PROFILES_DIR, 'workstyle.md');
export const PERSONAL_CONTENTS_PROFILE_PATH = path.join(PROFILES_DIR, 'personal-contents.md');
export const SANDBOXES_DIR = path.join(CRUX_DATA_DIR, 'sandboxes');

// Channel integration paths
export const CHANNELS_DIR = path.join(CRUX_DATA_DIR, 'channels');
export const PAIRING_STORE_PATH = path.join(CHANNELS_DIR, 'pairing-store.json');
export const WHATSAPP_AUTH_DIR = path.join(CHANNELS_DIR, 'whatsapp-auth');
export const CRUX_AVATAR_PATH = path.join(CHANNELS_DIR, 'crux-avatar.png');
export const TELEGRAM_CONFIG_PATH = path.join(CHANNELS_DIR, 'telegram-config.json');
export const TELEGRAM_SESSION_PATH = path.join(CHANNELS_DIR, 'telegram-session');

// Legacy path for migration detection
export const LEGACY_DATA_DIR = path.join(__dirname, 'data');
