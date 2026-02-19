// config.ts
import os from 'os';

export const PORT = 3000;
export const OPENCODE_PORT = 3999;
export const BROWSER_WS_PORT = 9999; // WebSocket port for browser extension
export const PLATFORM = os.platform();
export const IS_WINDOWS = PLATFORM === 'win32';
export const OPENCODE_CMD = IS_WINDOWS ? 'opencode.cmd' : 'opencode';