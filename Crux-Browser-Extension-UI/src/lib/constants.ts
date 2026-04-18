// lib/constants.ts
// Extension runtime config. The extension talks to BOTH:
//   - the local Electron-bundled backend (chat, sessions, opencode) on a
//     port in 47561-47570 chosen at install time by the desktop app
//   - the hosted backend (auth, OAuth, channel admin) at localhost:3000 in
//     dev / https://api.crux.org.in in prod
//
// Port discovery: we probe /api/health on each candidate port and cache the
// first 200. Cached in chrome.storage.local so we don't re-probe on every
// popup open. If the cached port stops responding we reprobe.

export const HOSTED_URL = 'http://localhost:3000';
// TODO(prod-release): switch to https://api.crux.org.in at build time

export const LOCAL_PORT_RANGE_START = 47561;
export const LOCAL_PORT_RANGE_END = 47570;
export const LOCAL_PORT_CACHE_KEY = 'crux.local-backend-port';

export const DEFAULT_PROJECT_ID = 'default';
export const SCROLL_THRESHOLD = 150;
export const SSE_RECONNECT_DELAY = 3000;
export const MAX_SSE_RETRIES = 5;

const HEALTH_TIMEOUT_MS = 500;

type ChromeStorage = { get: (k: string) => Promise<Record<string, unknown>>; set: (v: Record<string, unknown>) => Promise<void> };

const getChromeStorage = (): ChromeStorage | null => {
  try {
    const storage: any = (globalThis as any).chrome?.storage?.local;
    if (!storage) return null;
    return {
      get: (k) => new Promise((resolve) => storage.get([k], resolve)),
      set: (v) => new Promise((resolve) => storage.set(v, () => resolve())),
    };
  } catch {
    return null;
  }
};

const probeHealth = async (port: number): Promise<boolean> => {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
};

let cachedLocalPort: number | null = null;
let discoveryPromise: Promise<number | null> | null = null;

const persistPort = async (port: number): Promise<void> => {
  const storage = getChromeStorage();
  if (!storage) return;
  await storage.set({ [LOCAL_PORT_CACHE_KEY]: port });
};

const isPortInRange = (port: number): boolean => {
  return port >= LOCAL_PORT_RANGE_START && port <= LOCAL_PORT_RANGE_END;
};

const restorePort = async (): Promise<number | null> => {
  const storage = getChromeStorage();
  if (!storage) return null;
  try {
    const v = await storage.get(LOCAL_PORT_CACHE_KEY);
    const port = v[LOCAL_PORT_CACHE_KEY];
    // Pre-split installs cached port 3000 (the old monolith). A value like that
    // still happens to respond healthy in dev (same box runs both servers),
    // which hides the mismatch until a packaged install silently talks to the
    // wrong backend. Only trust restored ports that are in the Electron range.
    if (typeof port !== 'number' || !isPortInRange(port)) return null;
    return port;
  } catch {
    return null;
  }
};

export const discoverLocalPort = async (): Promise<number | null> => {
  if (cachedLocalPort !== null && await probeHealth(cachedLocalPort)) {
    return cachedLocalPort;
  }
  if (discoveryPromise) return discoveryPromise;

  discoveryPromise = (async () => {
    const prior = await restorePort();
    if (prior !== null && await probeHealth(prior)) {
      cachedLocalPort = prior;
      return prior;
    }
    for (let p = LOCAL_PORT_RANGE_START; p <= LOCAL_PORT_RANGE_END; p++) {
      if (await probeHealth(p)) {
        cachedLocalPort = p;
        await persistPort(p);
        return p;
      }
    }
    return null;
  })();

  try {
    return await discoveryPromise;
  } finally {
    discoveryPromise = null;
  }
};

export const getLocalBaseUrl = async (): Promise<string> => {
  const port = await discoverLocalPort();
  if (port === null) {
    throw new Error('Crux desktop app is not running. Open it and try again.');
  }
  return `http://127.0.0.1:${port}`;
};

/**
 * Synchronous snapshot of the last-discovered local port. Returns null if
 * discoverLocalPort() hasn't resolved yet (pre-first-paint) — callers that
 * NEED a URL right now (e.g. `<img src>` attributes) should fall back to
 * BASE_URL or render a placeholder.
 */
export const getLocalBaseUrlSync = (): string | null => {
  return cachedLocalPort !== null ? `http://127.0.0.1:${cachedLocalPort}` : null;
};

export const invalidateLocalPort = (): void => {
  cachedLocalPort = null;
};

// Back-compat: some older callers read BASE_URL as a string literal. New code
// should call getLocalBaseUrl() (async). This export is the synchronous
// fallback — it points at the legacy localhost:3000 and will only work if
// the user is still running the old monolith.
export const BASE_URL = 'http://localhost:3000';
