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

// Per-install token from Electron (local-token-get IPC). The local backend
// 401s any request without it. Seeded by initApiClient() before first render.
let localToken: string | null = null;

export const getLocalToken = (): string | null => localToken;

// For URLs the browser fetches itself (EventSource, <img src>) — no headers there.
export const withLocalToken = (url: string): string =>
  localToken ? `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(localToken)}` : url;

api.interceptors.request.use((config) => {
  if (localToken) {
    config.headers = config.headers || {};
    (config.headers as any).Authorization = `Bearer ${localToken}`;
  }
  return config;
});

// ── 402 PAYMENT_REQUIRED handler ──
// Registered by BillingProvider on mount — see context/BillingContext.tsx.
// The local backend returns 402 from /api/chat etc. for unpaid users, and
// this hook lets the UI surface that as a toast + navigate without every
// call site having to catch it manually.
type Payment402Handler = () => void;
let onPaymentRequired: Payment402Handler | null = null;

export const setOnPaymentRequired = (handler: Payment402Handler | null): void => {
  onPaymentRequired = handler;
};

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err?.response?.status;
    const code = err?.response?.data?.error;
    if (status === 402 || code === 'PAYMENT_REQUIRED') {
      try { onPaymentRequired?.(); } catch { /* ignore handler errors */ }
    }
    return Promise.reject(err);
  },
);

/**
 * Resolves the runtime backend URL. In Electron, asks the main process for the
 * dynamically-chosen port (47561-47570). In a plain browser dev, falls back to
 * VITE_API_URL. Must be awaited from main.tsx before rendering React so that
 * the first render's API calls go to the right host.
 *
 * Also seeds the install token so the very first request carries it.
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
        }
      } catch (err) {
        console.warn('[api] failed to read backend port from Electron:', err);
      }
    }
    if (electronApi && typeof electronApi.getLocalToken === 'function') {
      try {
        localToken = (await electronApi.getLocalToken()) || null;
      } catch (err) {
        console.warn('[api] failed to read local token from Electron:', err);
      }
    }
  })();
  return initPromise;
};

export const getApiBaseUrl = (): string => API_BASE_URL;
export const getApiOrigin = (): string => API_ORIGIN;

export default api;
