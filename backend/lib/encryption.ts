// lib/encryption.ts
// AES-256-GCM encryption/decryption utility
// Uses Node.js built-in crypto — zero external dependencies

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createLogger } from '../utils/logger.js';
import { backendSecret } from '../config/env.js';

const log = createLogger('ENCRYPTION');

// ── Crypto Parameters ──
const ALGORITHM = 'aes-256-gcm';
const KEY_SIZE_BYTES = 32;
const HEX_KEY_LENGTH = KEY_SIZE_BYTES * 2;
const IV_LENGTH = 12; // GCM standard
const TAG_LENGTH = 16; // GCM standard

let encryptionKey: Buffer | null = null;

/**
 * Call at server startup — throws if ENCRYPTION_KEY is missing or not a valid 32-byte hex string.
 *
 * Security: never logs the key value. The previous "auto-generate and log for dev convenience"
 * behavior leaked the key into stdout (and any platform log capture). Now we require it to be
 * set in both dev and prod, with a clear error message pointing to the generation command.
 */
export const ensureEncryptionKey = (): void => {
  const keyHex = backendSecret('ENCRYPTION_KEY');

  if (!keyHex) {
    throw new Error(
      `ENCRYPTION_KEY is not set. This is required to encrypt stored credentials.\n` +
      `Generate one with:\n` +
      `  node -e "console.log(require('crypto').randomBytes(${KEY_SIZE_BYTES}).toString('hex'))"\n` +
      `Then add it to your .env file as ENCRYPTION_KEY=<value>`
    );
  }

  const isValidHexKey = keyHex.length === HEX_KEY_LENGTH && /^[0-9a-fA-F]+$/.test(keyHex);
  if (!isValidHexKey) {
    throw new Error(
      `ENCRYPTION_KEY must be a ${HEX_KEY_LENGTH}-character hex string (${KEY_SIZE_BYTES} bytes). ` +
      `Generate one with: node -e "console.log(require('crypto').randomBytes(${KEY_SIZE_BYTES}).toString('hex'))"`
    );
  }

  encryptionKey = Buffer.from(keyHex, 'hex');
  log.info('Encryption key loaded');
};

const getKey = (): Buffer => {
  if (!encryptionKey) {
    ensureEncryptionKey();
  }
  return encryptionKey!;
};

/**
 * Returns "iv:tag:ciphertext" (all base64-encoded, colon-separated).
 */
export const encrypt = (plaintext: string): string => {
  const key = getKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);

  const tag = cipher.getAuthTag();

  return [
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
};

/**
 * Expects "iv:tag:ciphertext" format (all base64-encoded, colon-separated).
 */
export const decrypt = (encrypted: string): string => {
  const key = getKey();
  const parts = encrypted.split(':');

  if (parts.length !== 3) {
    throw new Error('Invalid encrypted format - expected "iv:tag:ciphertext"');
  }

  const [ivB64, tagB64, ciphertextB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ciphertextB64, 'base64');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString('utf8');
};

// A wrong (but well-formed) key would make every saved secret unreadable, and the next save of a
// store would replace what it can't read. So the data dir remembers HMAC(key, label) from the first
// boot, and a later boot with a different key refuses to start.
/** Exit status of a boot refused by verifyEncryptionKeyCheck (EX_CONFIG); the desktop spawner keys its dialog on it. */
export const KEY_MISMATCH_EXIT_CODE = 78;

export const verifyEncryptionKeyCheck = (dataDir: string): void => {
  const file = path.join(dataDir, '.system', 'key-check');
  const expected = crypto.createHmac('sha256', getKey()).update('crux-key-check').digest('hex');
  let stored: string;
  try {
    stored = fs.readFileSync(file, 'utf8').trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, expected, { mode: 0o600, flag: 'wx' });
    log.info('Encryption key check created');
    return;
  }
  const match = stored.length === expected.length && crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(expected));
  if (!match) {
    throw Object.assign(new Error(
      `ENCRYPTION_KEY does not match the key this data folder was set up with (${dataDir}). ` +
      `Saved connector, channel and MCP secrets cannot be read with it, so Crux will not start. ` +
      `Restore the original key. To start over anyway (secrets saved under the old key stay unreadable), delete ${file}.`
    ), { code: 'ENCRYPTION_KEY_MISMATCH' });
  }
};
