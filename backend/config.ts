// config.ts
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PORT = 3000;
export const OPENCODE_PORT = 3999;
export const PLATFORM = os.platform();
export const IS_WINDOWS = PLATFORM === 'win32';
export const OPENCODE_CMD = IS_WINDOWS ? 'opencode.cmd' : 'opencode';

// Browser-use MCP (CDP) configuration
export const CDP_PORT = 9222;
export const BROWSER_USE_MCP_DIR = path.join(__dirname, 'browser-use-mcp');
export const BROWSER_USE_SERVER = path.join(BROWSER_USE_MCP_DIR, 'server.py');

// Sandbox folder path - used when no user folder is connected
export const SANDBOX_PATH = path.join(__dirname, 'data', 'sandbox');