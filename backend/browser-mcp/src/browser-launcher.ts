// browser-launcher.ts
// Browser control is now handled via Chrome Extension
// This file is kept for API compatibility but no longer launches Chrome

import { isExtensionConnected } from './websocket.js';

// ---------------------------------------------------------------------------
// Legacy API - Now uses Chrome Extension
// ---------------------------------------------------------------------------

export interface LaunchOptions {
  cdpPort?: number;
  profileDir?: string;
  headless?: boolean;
}

/**
 * Check if browser control is available (extension connected)
 * Replaces the old CDP-based browser launch
 */
export async function ensureBrowserRunning(_options: LaunchOptions = {}): Promise<void> {
  // In extension mode, we don't need to launch anything
  // The extension connects via WebSocket when the user installs it

  if (!isExtensionConnected()) {
    console.log('[browser-launcher] Browser extension not connected');
    console.log('[browser-launcher] Please install the OpenCode Browser Control extension');
    // Don't throw - let the actual tool calls handle the error with better context
  } else {
    console.log('[browser-launcher] Browser extension is connected');
  }
}

/**
 * Check if browser is available (extension connected)
 */
export async function isBrowserRunning(): Promise<boolean> {
  return isExtensionConnected();
}

/**
 * No-op - browser is managed by the extension
 */
export async function stopBrowser(): Promise<void> {
  // Nothing to stop - extension manages its own lifecycle
}

/**
 * No-op - kept for API compatibility
 */
export async function launchBrowserWithCDP(_options: LaunchOptions = {}): Promise<string> {
  console.log('[browser-launcher] CDP launch is deprecated - using Chrome Extension instead');
  return 'extension://connected';
}
