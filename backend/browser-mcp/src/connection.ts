// connection.ts
// WebSocket-based connection management for browser automation via Chrome extension

import {
  isExtensionConnected,
  getExtensionInfo,
  sendCommand,
} from './websocket.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ConnectionConfig {
  /** WebSocket server URL (default: ws://localhost:3001) */
  wsEndpoint: string;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

let config: ConnectionConfig = {
  wsEndpoint: 'ws://localhost:3001',
};

export function configure(cfg: Partial<ConnectionConfig>): void {
  config = { ...config, ...cfg };
}

/**
 * Configure from environment variables
 */
export function configureFromEnv(): ConnectionConfig {
  const wsEndpoint = process.env.BROWSER_WS_ENDPOINT || 'ws://localhost:3001';
  config = { wsEndpoint };
  return config;
}

// ---------------------------------------------------------------------------
// Connection Management
// ---------------------------------------------------------------------------

/**
 * Check if the browser extension is connected
 */
export function isConnected(): boolean {
  return isExtensionConnected();
}

/**
 * Ensure the extension is connected, throw if not
 */
export async function ensureConnected(): Promise<void> {
  if (!isExtensionConnected()) {
    throw new Error(
      'Browser extension not connected. Please:\n' +
      '1. Install the OpenCode Browser Control extension\n' +
      '2. Load it in Chrome (chrome://extensions → Load unpacked)\n' +
      '3. Check the extension popup shows "Connected"'
    );
  }
}

/**
 * Get information about the connected extension
 */
export function getConnectionInfo(): { userAgent?: string } {
  return getExtensionInfo();
}

// ---------------------------------------------------------------------------
// Page Management (via Extension)
// ---------------------------------------------------------------------------

// Track the current "page" - in extension mode, this is really the active tab
let currentPageName = 'main';

/**
 * Get the current page/tab
 * In extension mode, we track which tab is "active" for commands
 */
export async function getPage(pageName: string = 'main'): Promise<string> {
  await ensureConnected();
  currentPageName = pageName;
  return pageName;
}

/**
 * Reset connection state
 */
export function resetConnection(): void {
  currentPageName = 'main';
}

// ---------------------------------------------------------------------------
// Utility Functions
// ---------------------------------------------------------------------------

/**
 * Wait for page to load
 * In extension mode, this sends a wait command
 */
export async function waitForPageLoad(timeout = 3000): Promise<void> {
  try {
    await sendCommand('wait', {
      condition: 'timeout',
      timeout: Math.min(timeout, 1000)
    }, timeout + 1000);
  } catch {
    // Ignore timeout errors
  }
}

/**
 * Wait for page to stabilize (network idle)
 */
export async function waitForPageStable(timeout = 10000): Promise<void> {
  try {
    await sendCommand('wait', {
      condition: 'network_idle',
      timeout
    }, timeout + 5000);
  } catch {
    // Ignore timeout errors - page may already be stable
  }
}
