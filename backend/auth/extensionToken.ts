// auth/extensionToken.ts
// Chrome extension pairing. The extension picks a random id and opens
// crux://pair?id=<id>; Electron asks the user and, on approve, posts that id to
// /api/extension/pair/approve with the install token. The extension then claims
// a fresh extension token once, from its pinned origin, within PAIR_TTL_MS.
// The token only opens the routes the sidepanel needs (localRequestGuard.ts),
// only its sha256 is stored, and pairing again or "Disconnect" replaces/deletes it.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR } from '../config.js';

const PAIR_TTL_MS = 2 * 60_000;
const MAX_PENDING = 16;
const TOKEN_FILE = path.join(CRUX_DATA_DIR, '.system', 'extension-token.sha256');

// >= 128 bits of base64url/hex; the extension sends 64 hex chars.
export const PAIR_ID_RE = /^[A-Za-z0-9_-]{32,128}$/;

const approvedAt = new Map<string, number>();
let tokenHash: string | null | undefined; // undefined = not read from disk yet

const sha256 = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');

const storedHash = (): string | null => {
  if (tokenHash === undefined) {
    // A corrupt/empty file counts as not paired (only a sha256 hex digest is valid).
    try { tokenHash = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { tokenHash = null; }
    if (tokenHash !== null && !/^[0-9a-f]{64}$/.test(tokenHash)) tokenHash = null;
  }
  return tokenHash;
};

const pruneExpired = (now: number): void => {
  for (const [id, at] of approvedAt) if (now - at > PAIR_TTL_MS) approvedAt.delete(id);
};

/** Electron calls this (install token) after the user approved crux://pair?id=<id>. */
export const approvePairing = (id: string): boolean => {
  if (!PAIR_ID_RE.test(id)) return false;
  const now = Date.now();
  pruneExpired(now);
  if (approvedAt.size >= MAX_PENDING) return false;
  approvedAt.set(id, now);
  return true;
};

/** One-time: returns a new token for an approved, unexpired id, else null. */
export const claimPairing = (id: string): string | null => {
  const at = approvedAt.get(id);
  if (at === undefined) return null;
  approvedAt.delete(id);
  if (Date.now() - at > PAIR_TTL_MS) return null;
  const token = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  fs.writeFileSync(TOKEN_FILE, `${sha256(token)}\n`, { mode: 0o600 });
  tokenHash = sha256(token);
  return token;
};

export const matchesExtensionToken = (token: string): boolean => {
  const expected = storedHash();
  if (!expected) return false;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const isExtensionPaired = (): boolean => storedHash() !== null;

export const revokeExtensionToken = (): void => {
  tokenHash = null;
  fs.rmSync(TOKEN_FILE, { force: true });
};
