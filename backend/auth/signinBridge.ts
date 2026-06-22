// auth/signinBridge.ts
// Short-lived in-memory hand-off between a system-browser OAuth completion and
// the Electron desktop app. Google sign-in opens the user's default browser;
// better-auth lands the session cookie there. The desktop app needs both the
// cookie (so its webview's hosted-API calls authenticate) and a local-bundle
// JWT (so the bundled backend trusts requests). Embedding either in a
// `crux://` URL would leak through browser history and Referer; instead we
// stash them under a random id and let the desktop trade the id for the
// payload over a normal HTTPS POST.
//
// TTL is 60s — enough for the OS to dispatch the deep link and the renderer
// to issue one fetch, but short enough that a stolen id from history can't
// replay later. Single-use: consumeBridge() deletes on read.
//
// Capacity is bounded so a misbehaving client can't wedge the process. When
// full we evict the oldest entry — losing one in-flight signin is preferable
// to growing memory unboundedly.
//
// Lives in-process: hosted backend is a single Render instance. If we ever
// scale horizontally this needs to move to Redis (or any shared TTL store).

import crypto from 'crypto';

const TTL_MS = 60_000;
const MAX_ENTRIES = 100;

export interface SigninBridgePayload {
  jwt: string;
  cookies: string;
  // Lifetime (seconds) the desktop should give the relayed cookies. The Cookie
  // header only carries name=value — the original Max-Age is lost — so without
  // this the desktop installs them as session cookies that die on app quit,
  // and Google sign-in fails to persist. Mirrors better-auth's session expiry.
  cookieMaxAgeSeconds?: number;
}

interface BridgeEntry {
  payload: SigninBridgePayload;
  expiresAt: number;
}

const bridges = new Map<string, BridgeEntry>();

const evictExpired = (): void => {
  const now = Date.now();
  for (const [id, entry] of bridges) {
    if (entry.expiresAt <= now) bridges.delete(id);
  }
};

const evictOldestIfFull = (): void => {
  if (bridges.size < MAX_ENTRIES) return;
  const oldest = bridges.keys().next().value;
  if (oldest) bridges.delete(oldest);
};

export const mintBridge = (payload: SigninBridgePayload): string => {
  evictExpired();
  evictOldestIfFull();
  const id = crypto.randomBytes(24).toString('base64url');
  bridges.set(id, { payload, expiresAt: Date.now() + TTL_MS });
  return id;
};

export const consumeBridge = (id: string): SigninBridgePayload | null => {
  evictExpired();
  const entry = bridges.get(id);
  if (!entry) return null;
  bridges.delete(id);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.payload;
};
