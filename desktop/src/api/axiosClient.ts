import axios from 'axios';

// Live bindings — these get mutated by initApiClient() once Electron tells us
// the backend port. Consumers that read inside functions (almost all of them)
// see the up-to-date value automatically; the rare module-top consumer should
// instead call getApiBaseUrl() / getApiOrigin() to fail loud if init was missed.
//
// Bootstrap value: the Vite env var if set, else localhost:3000 — matches the
// previous behavior so plain `vite` dev (no Electron) still resolves.
const VITE_FALLBACK_BASE_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:3000/api';

export let API_BASE_URL: string = VITE_FALLBACK_BASE_URL;
export let API_ORIGIN: string = (() => {
  try { return new URL(VITE_FALLBACK_BASE_URL).origin; } catch { return ''; }
})();

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 30000,
});

let initPromise: Promise<void> | null = null;

/**
 * Resolves the runtime backend URL. In Electron, asks the main process for the
 * dynamically-chosen port (47561-47570). In a plain browser dev, falls back to
 * VITE_API_URL. Must be awaited from main.tsx before rendering React so that
 * the first render's API calls go to the right host.
 */
export const initApiClient = async (): Promise<void> => {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const electronApi = (window as any).electronAPI;
    if (electronApi && typeof electronApi.getBackendPort === 'function') {
      try {
        const port: number | null = await electronApi.getBackendPort();
        if (typeof port === 'number' && port > 0) {
          API_BASE_URL = `http://127.0.0.1:${port}/api`;
          API_ORIGIN = `http://127.0.0.1:${port}`;
          api.defaults.baseURL = API_BASE_URL;
          return;
        }
      } catch (err) {
        console.warn('[api] failed to read backend port from Electron:', err);
      }
    }
    // Browser-only dev — keep the bootstrap fallback. Nothing to mutate.
  })();
  return initPromise;
};

export const getApiBaseUrl = (): string => API_BASE_URL;
export const getApiOrigin = (): string => API_ORIGIN;

export default api;
