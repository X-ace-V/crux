// connection.ts
// Simplified CDP connection management for browser automation
// Based on Accomplish's dev-browser-mcp

import { chromium, type Browser, type Page } from 'playwright';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ConnectionConfig {
  /** CDP endpoint URL (e.g. http://localhost:9222) */
  cdpEndpoint: string;
  /** Optional headers for CDP connection (e.g. auth) */
  cdpHeaders?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------

let browser: Browser | null = null;
let connectingPromise: Promise<Browser> | null = null;
const pageRegistry = new Map<string, Page>();

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

let config: ConnectionConfig = {
  cdpEndpoint: 'http://localhost:9222',
};

export function configure(cfg: Partial<ConnectionConfig>): void {
  config = { ...config, ...cfg };
}

/**
 * Configure from environment variables
 */
export function configureFromEnv(): ConnectionConfig {
  const cdpEndpoint = process.env.CDP_ENDPOINT || 'http://localhost:9222';
  const headers: Record<string, string> = {};

  if (process.env.CDP_SECRET) {
    headers['X-CDP-Secret'] = process.env.CDP_SECRET;
  }

  config = { cdpEndpoint, cdpHeaders: headers };
  return config;
}

// ---------------------------------------------------------------------------
// Connection Management
// ---------------------------------------------------------------------------

export function getBrowser(): Browser | null {
  return browser;
}

export async function ensureConnected(): Promise<Browser> {
  if (browser && browser.isConnected()) {
    return browser;
  }

  if (connectingPromise) {
    return connectingPromise;
  }

  connectingPromise = (async () => {
    try {
      console.error(`[browser-mcp] Connecting to CDP at ${config.cdpEndpoint}...`);

      const options: { headers?: Record<string, string> } = {};
      if (config.cdpHeaders && Object.keys(config.cdpHeaders).length > 0) {
        options.headers = config.cdpHeaders;
      }

      browser = await chromium.connectOverCDP(config.cdpEndpoint, options);
      console.error('[browser-mcp] Connected to browser');

      // Reset download behavior to Chrome's native
      // (Playwright hijacks downloads by default)
      try {
        const cdpSession = await browser.newBrowserCDPSession();
        await cdpSession.send('Browser.setDownloadBehavior', { behavior: 'default' });
        await cdpSession.detach();
      } catch (err) {
        console.error('[browser-mcp] Failed to reset download behavior:', err);
      }

      return browser;
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
}

// ---------------------------------------------------------------------------
// Page Management
// ---------------------------------------------------------------------------

export async function getPage(pageName: string = 'main'): Promise<Page> {
  // Return existing page from registry
  const existing = pageRegistry.get(pageName);
  if (existing && !existing.isClosed()) {
    return existing;
  }

  // Create new page
  const b = await ensureConnected();
  const context = b.contexts()[0];
  if (!context) {
    throw new Error('No browser context available');
  }

  const page = await context.newPage();
  pageRegistry.set(pageName, page);

  page.on('close', () => {
    pageRegistry.delete(pageName);
  });

  return page;
}

export function listPages(): string[] {
  return Array.from(pageRegistry.keys()).filter((name) => {
    const page = pageRegistry.get(name);
    return page && !page.isClosed();
  });
}

export async function closePage(pageName: string): Promise<boolean> {
  const page = pageRegistry.get(pageName);
  if (!page) return false;

  pageRegistry.delete(pageName);
  if (!page.isClosed()) {
    await page.close();
  }
  return true;
}

export function resetConnection(): void {
  browser = null;
  connectingPromise = null;
  pageRegistry.clear();
}

// ---------------------------------------------------------------------------
// Utility Functions
// ---------------------------------------------------------------------------

export async function waitForPageLoad(page: Page, timeout = 3000): Promise<void> {
  try {
    await page.waitForLoadState('domcontentloaded', { timeout });
  } catch {
    // Intentionally ignore timeout - page may already be loaded
  }
}
