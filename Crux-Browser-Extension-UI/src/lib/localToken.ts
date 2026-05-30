// lib/localToken.ts
// Stores the JWT minted by hosted /api/local-token/issue and attaches it to
// every request to the local Electron-bundled backend. The extension can't
// authenticate the local backend via cookies (different origin, no better-auth
// there), so it must carry a Bearer token of its own.
//
// Cache layers:
//   1. module-level `cachedToken` — hot path, no awaits
//   2. chrome.storage.local — persists across sidepanel reloads
//   3. POST /api/local-token/issue — mints a fresh one from hosted, using the
//      better-auth session cookie that's already set
//
// `issueInFlight` dedupes concurrent refreshes so a burst of 401s from startup
// produces a single /issue call.

import { HOSTED_URL } from './constants';

const TOKEN_STORAGE_KEY = 'crux.local-token';

type ChromeStorage = {
  get: (k: string) => Promise<Record<string, unknown>>;
  set: (v: Record<string, unknown>) => Promise<void>;
  remove: (k: string) => Promise<void>;
};

const getChromeStorage = (): ChromeStorage | null => {
  try {
    const storage: any = (globalThis as any).chrome?.storage?.local;
    if (!storage) return null;
    return {
      get: (k) => new Promise((resolve) => storage.get([k], resolve)),
      set: (v) => new Promise((resolve) => storage.set(v, () => resolve())),
      remove: (k) => new Promise((resolve) => storage.remove([k], () => resolve())),
    };
  } catch {
    return null;
  }
};

let cachedToken: string | null = null;
let issueInFlight: Promise<string | null> | null = null;

const readFromStorage = async (): Promise<string | null> => {
  const storage = getChromeStorage();
  if (!storage) return null;
  try {
    const v = await storage.get(TOKEN_STORAGE_KEY);
    const token = v[TOKEN_STORAGE_KEY];
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
};

const writeToStorage = async (token: string): Promise<void> => {
  const storage = getChromeStorage();
  if (!storage) return;
  try {
    await storage.set({ [TOKEN_STORAGE_KEY]: token });
  } catch { /* private mode / quota */ }
};

const removeFromStorage = async (): Promise<void> => {
  const storage = getChromeStorage();
  if (!storage) return;
  try {
    await storage.remove(TOKEN_STORAGE_KEY);
  } catch { /* best effort */ }
};

const issueFromHosted = async (): Promise<string | null> => {
  try {
    const res = await fetch(`${HOSTED_URL}/api/local-token/issue`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    const token: unknown = (data as any).token;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
};

/** Fetch a fresh JWT from hosted, store it, replace the cache. Dedupes
 *  concurrent callers so we don't fire multiple /issue calls. */
export const refreshLocalToken = async (): Promise<string | null> => {
  if (issueInFlight) return issueInFlight;
  issueInFlight = (async () => {
    const token = await issueFromHosted();
    if (token) {
      cachedToken = token;
      await writeToStorage(token);
    }
    return token;
  })();
  try {
    return await issueInFlight;
  } finally {
    issueInFlight = null;
  }
};

/** Return the current token — memory first, then storage, then mint a fresh
 *  one from hosted. Returns null if the user isn't authenticated on hosted. */
export const getLocalToken = async (): Promise<string | null> => {
  if (cachedToken) return cachedToken;
  const stored = await readFromStorage();
  if (stored) {
    cachedToken = stored;
    return stored;
  }
  return refreshLocalToken();
};

/** Synchronous snapshot of the currently cached token. Returns null before the
 *  first successful load. Meant for callers that can't await (e.g. the
 *  EventSource URL builder if the caller is not already async). */
export const getLocalTokenSync = (): string | null => cachedToken;

/** Decode the `paid` claim (Crux Pro entitlement) out of a local-token JWT
 *  without verifying its signature — the signature is the *server's* job; here
 *  we only read the claim to drive UI (show the upgrade gate vs. the chat).
 *  Returns false for a null / malformed / claim-less token (safe default:
 *  treat as unpaid, matching the backend's verifyLocalToken). */
export const decodeTokenPaid = (token: string | null): boolean => {
  if (!token) return false;
  try {
    const payload = token.split('.')[1];
    if (!payload) return false;
    // base64url → base64, then pad to a multiple of 4 for atob.
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { paid?: unknown };
    return claims.paid === true;
  } catch {
    return false;
  }
};

/** Sign-out path — drops the cache and the stored entry. */
export const clearLocalToken = async (): Promise<void> => {
  cachedToken = null;
  await removeFromStorage();
};

/** Install a token minted by some path other than /api/local-token/issue —
 *  currently only the desktop pairing flow (Option B). Caller is trusted to
 *  have verified the token's provenance; we just cache + persist it so the
 *  next /agent/* request carries it. */
export const setLocalToken = async (token: string): Promise<void> => {
  if (typeof token !== 'string' || token.length === 0) return;
  cachedToken = token;
  await writeToStorage(token);
};
