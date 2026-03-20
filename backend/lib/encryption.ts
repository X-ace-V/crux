// lib/encryption.ts
// AES-256-GCM encryption/decryption utility
// Uses Node.js built-in crypto — zero external dependencies

import crypto from 'crypto';
import { createLogger } from '../utils/logger.js';

const log = createLogger('ENCRYPTION');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // GCM standard
const TAG_LENGTH = 16; // GCM standard

let encryptionKey: Buffer | null = null;

/**
 * Ensure ENCRYPTION_KEY env var is set and valid.
 * Call at server startup — throws if missing or invalid.
 */
export const ensureEncryptionKey = (): void => {
  const keyHex = process.env.ENCRYPTION_KEY;

  if (!keyHex) {
    // Auto-generate and warn if missing (development convenience)
    const generated = crypto.randomBytes(32).toString('hex');
    log.warn(
      `ENCRYPTION_KEY not set. Auto-generated for this session: ENCRYPTION_KEY=${generated} — ` +
      'Add this to your .env file to persist encrypted data across restarts.'
    );
    process.env.ENCRYPTION_KEY = generated;
    encryptionKey = Buffer.from(generated, 'hex');
    return;
  }

  if (keyHex.length !== 64 || !/^[0-9a-fA-F]+$/.test(keyHex)) {
    throw new Error(
      'ENCRYPTION_KEY must be a 64-character hex string (32 bytes). ' +
      'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
    );
  }

  encryptionKey = Buffer.from(keyHex, 'hex');
  log.info('Encryption key loaded');
};

/**
 * Get the encryption key, lazily initializing if needed.
 */
const getKey = (): Buffer => {
  if (!encryptionKey) {
    ensureEncryptionKey();
  }
  return encryptionKey!;
};

/**
 * Encrypt a plaintext string using AES-256-GCM.
 * Returns a string in the format: "iv:tag:ciphertext" (all base64-encoded).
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
 * Decrypt an encrypted string (format: "iv:tag:ciphertext", all base64).
 * Returns the original plaintext.
 */
export const decrypt = (encrypted: string): string => {
  const key = getKey();
  const parts = encrypted.split(':');

  if (parts.length !== 3) {
    throw new Error('Invalid encrypted format — expected "iv:tag:ciphertext"');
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
