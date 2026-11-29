// lib/localToken.ts
// The extension's own token for the local desktop backend, obtained by pairing:
// we pick a random id, open crux://pair?id=<id> (the desktop app asks the user),
// then poll /api/extension/pair/claim until the backend hands the token over
// once. Kept in memory + chrome.storage.local; a 401 drops it (revoked in the
// desktop app's settings) and the UI goes back to the Connect screen.

import { getLocalBaseUrl } from './constants';
import { fireDeepLink } from './deepLink';

const TOKEN_STORAGE_KEY = 'crux.local-token';
export const UNPAIRED_EVENT = 'crux-unpaired';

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

const PAIR_POLL_MS = 1_500;
const PAIR_TIMEOUT_MS = 2 * 60_000; // backend forgets an approved id after 2 min

const randomPairingId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');

const claimToken = async (id: string): Promise<string | null> => {
  try {
    const res = await fetch(`${await getLocalBaseUrl()}/api/extension/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) return null;
    const token: unknown = (await res.json().catch(() => ({}))).token;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
};

/** Opens the desktop app's approval prompt and waits for the token. Must run
 *  inside a click handler (Chrome only fires external protocols on a gesture). */
export const pairWithDesktop = async (): Promise<string | null> => {
  const id = randomPairingId();
  fireDeepLink(`crux://pair?id=${id}`);
  const deadline = Date.now() + PAIR_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, PAIR_POLL_MS));
    const token = await claimToken(id);
    if (token) {
      cachedToken = token;
      await writeToStorage(token);
      return token;
    }
  }
  return null;
};

/** Current token from memory or storage; null when not paired. */
export const getLocalToken = async (): Promise<string | null> => {
  if (cachedToken) return cachedToken;
  const stored = await readFromStorage();
  if (stored) cachedToken = stored;
  return stored;
};

/** Synchronous snapshot of the currently cached token. Returns null before the
 *  first successful load. Meant for callers that can't await (e.g. the
 *  EventSource URL builder if the caller is not already async). */
export const getLocalTokenSync = (): string | null => cachedToken;

/** Drops the token (401 = revoked in the desktop app, or the user disconnected).
 *  With `staleToken`, only if that is still the current one. */
export const clearLocalToken = async (staleToken?: string): Promise<void> => {
  if (staleToken && staleToken !== cachedToken) return; // a newer pairing already replaced it
  cachedToken = null;
  await removeFromStorage();
  window.dispatchEvent(new Event(UNPAIRED_EVENT));
};
