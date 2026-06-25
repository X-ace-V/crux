import axios from 'axios';
import { getLocalBearer } from './axiosClient';

// Separate axios instance for calls that MUST hit the hosted backend instead
// of the local Electron-bundled one. Used by:
//   - authApi.ts (better-auth login, password reset, OAuth)
//   - any future hosted-only endpoint (license check, payment, prompts in
//     v1.1, channel-link admin)
//
// Hosted base URL comes from Electron IPC (which knows whether we're packaged
// or in dev) at runtime. Browser-only dev falls back to localhost:3000.

let HOSTED_BASE_URL: string = 'http://localhost:3000';
let initPromise: Promise<void> | null = null;

const hostedApi = axios.create({
  baseURL: HOSTED_BASE_URL,
  withCredentials: true, // hosted uses better-auth session cookies
  timeout: 30000,
});

// Carry the stateless JWT alongside the session cookie. Normally the cookie is
// the source of truth; this is the fallback the hosted backend verifies when
// Postgres is down and it can't validate the session row.
hostedApi.interceptors.request.use((config) => {
  const token = getLocalBearer();
  if (token) {
    config.headers = config.headers || {};
    (config.headers as any).Authorization = `Bearer ${token}`;
  }
  return config;
});

export const initHostedClient = async (): Promise<void> => {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const electronApi = (window as any).electronAPI;
    if (electronApi && typeof electronApi.getHostedUrl === 'function') {
      try {
        const url: string | null = await electronApi.getHostedUrl();
        if (typeof url === 'string' && url.length > 0) {
          HOSTED_BASE_URL = url.replace(/\/$/, '');
          hostedApi.defaults.baseURL = HOSTED_BASE_URL;
          return;
        }
      } catch (err) {
        console.warn('[hosted] failed to read hosted URL from Electron:', err);
      }
    }
    // Browser-only dev — keep the bootstrap fallback.
  })();
  return initPromise;
};

export const getHostedBaseUrl = (): string => HOSTED_BASE_URL;

export default hostedApi;
