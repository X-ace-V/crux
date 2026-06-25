// services/cloud/pairingCrypto.ts
// End-to-end crypto for desktop ↔ cloud pairing and ongoing config sync.
// Pure Node crypto, no deps. Runs on BOTH device kinds (desktop creates,
// cloud claims) — never on hosted, which by design only ever sees:
//
//   - sha256(code)      — the lookup key for a pending pairing
//   - ciphertext blobs  — AES-256-GCM under keys derived from material that
//                         never transits hosted in the clear
//
// Trust model: the pairing CODE is the root secret. The desktop generates it
// and shows it to the user; the user types it into their VPS. Hosted stores
// only its hash, so even a fully-compromised hosted backend cannot decrypt
// the pairing payload (which carries the user's API keys + the long-term
// syncSecret). All later config_sync pushes are encrypted with syncSecret,
// keeping hosted a blind mailbox forever.

import crypto from 'crypto';
import type { ConnectorSyncEntry } from '../mcp/connectors.js';

// No 0/O/1/I/L/U — the user hand-types this code into a terminal.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const CODE_LENGTH = 16; // ~78 bits of entropy
const SCRYPT_SALT = 'crux-cloud-pairing-v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;  // GCM standard
const SYNC_SECRET_BYTES = 32;

/** `XXXX-XXXX-XXXX-XXXX` — shown once on the desktop, typed once on the VPS. */
export const generatePairingCode = (): string => {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if ((i + 1) % 4 === 0 && i !== CODE_LENGTH - 1) code += '-';
  }
  return code;
};

/** Case/dash-insensitive so sloppy terminal paste still works. */
export const normalizePairingCode = (code: string): string => {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
};

/** What hosted stores and what claim requests carry — never the code itself. */
export const hashPairingCode = (code: string): string => {
  return crypto.createHash('sha256').update(normalizePairingCode(code)).digest('hex');
};

/** Key for the one-shot pairing payload. scrypt: code entropy is high but be hostile to brute force anyway. */
export const deriveKeyFromCode = (code: string): Buffer => {
  return crypto.scryptSync(normalizePairingCode(code), SCRYPT_SALT, KEY_BYTES);
};

/** Long-term shared secret carried INSIDE the encrypted pairing payload. */
export const generateSyncSecret = (): string => {
  return crypto.randomBytes(SYNC_SECRET_BYTES).toString('hex');
};

export const syncSecretToKey = (syncSecretHex: string): Buffer => {
  return Buffer.from(syncSecretHex, 'hex');
};

/**
 * Public fingerprint of a sync secret. The cloud device reports its keyId
 * via the catalog push so the desktop can tell WHICH secret the container
 * actually holds — that's what promotes a pending (freshly generated but
 * not yet claimed) secret to active, and what turns "decrypt failed" into
 * a precise "you re-paired without this container" diagnosis. Safe to
 * expose: derived via sha256, reveals nothing about the secret.
 */
export const syncKeyId = (syncSecretHex: string): string => {
  return crypto.createHash('sha256').update(`crux-sync-keyid:${syncSecretHex}`).digest('hex').slice(0, 12);
};

// "iv:tag:ciphertext" (base64 parts) — same wire shape as lib/encryption.ts
// but with an explicit caller-supplied key instead of the process-wide one.
export const encryptWithKey = (key: Buffer, plaintext: string): string => {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
};

export const decryptWithKey = (key: Buffer, encrypted: string): string => {
  const parts = encrypted.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted format - expected "iv:tag:ciphertext"');
  const [ivB64, tagB64, ctB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
};

// ── Payload shapes ──

// One-shot, encrypted with deriveKeyFromCode(code). Carries everything the
// fresh cloud container needs to become a fully-working second device.
// Encrypted subscription tokens (ChatGPT / Copilot / Grok OAuth). Already
// ciphertext from the desktop's AES box, shipped verbatim — the cloud device
// shares the same ENCRYPTION_KEY, so it stores them without re-encrypting.
export type SubscriptionSyncEntry = {
  access: string; refresh: string; expires: number; methodLabel: string; connectedAt: string;
  models?: string[];
};

export interface PairingPayload {
  v: 1;
  syncSecret: string;                       // hex — long-term config_sync key
  models: Record<string, { apiKey: string; savedAt: string }>;  // models.json snapshot
  configVersion: number;                    // baseline for config_sync versioning
  connectors?: ConnectorSyncEntry[];        // cloud-capable MCP connectors (config + creds)
  subscriptions?: Record<string, SubscriptionSyncEntry>;        // OAuth subscription tokens
}

// Recurring, encrypted with syncSecret. Full-replace semantics: the cloud
// overwrites its models.json when version > local (no merging, no deletions
// to reconcile — the desktop is the single writer).
export interface ConfigSyncPayload {
  v: 1;
  models: Record<string, { apiKey: string; savedAt: string }>;
  version: number;
  connectors?: ConnectorSyncEntry[];        // cloud-capable MCP connectors (config + creds)
  subscriptions?: Record<string, SubscriptionSyncEntry>;        // OAuth subscription tokens
}
