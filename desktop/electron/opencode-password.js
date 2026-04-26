// electron/opencode-password.js
// Per-install random password for the spawned opencode HTTP server. The local
// backend talks to opencode on localhost:4000+; the password protects that
// channel from any other process running on the same machine. We generate a
// fresh random value on first launch and persist it via safeStorage so the
// same install reuses the same password across restarts.
//
// On first launch:
//   - Generate 32 random bytes via Node crypto, encode as hex
//   - Encrypt with safeStorage (DPAPI on Windows / Keychain on macOS / libsecret
//     on Linux — keyed to the OS user account)
//   - Write the encrypted blob to <userData>/opencode-pw.enc
//
// On subsequent launches: read + decrypt the blob, return the hex string.
//
// safeStorage requires app.whenReady() — only call this from main.js after
// app.whenReady fires.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';

const PASSWORD_FILENAME = 'opencode-pw.enc';
const PASSWORD_BYTE_LENGTH = 32;

const passwordPath = () => path.join(app.getPath('userData'), PASSWORD_FILENAME);

const generateHexPassword = () => crypto.randomBytes(PASSWORD_BYTE_LENGTH).toString('hex');

const safeStorageReady = () => {
  if (safeStorage.isEncryptionAvailable()) return true;
  console.warn('[opencode-password] safeStorage not available — password will be persisted in cleartext (still inside the user-only userData dir)');
  return false;
};

/**
 * Returns the per-install opencode server password (32-byte hex string).
 * Generates + persists on first call; reads + decrypts on subsequent calls.
 */
export const getOrCreateOpencodeServerPassword = () => {
  const p = passwordPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });

  if (fs.existsSync(p)) {
    try {
      const blob = fs.readFileSync(p);
      if (safeStorageReady()) {
        const decrypted = safeStorage.decryptString(blob);
        if (/^[0-9a-fA-F]{64}$/.test(decrypted)) return decrypted;
      } else {
        const raw = blob.toString('utf-8');
        if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw;
      }
      console.warn('[opencode-password] existing opencode-pw.enc malformed — regenerating');
    } catch (err) {
      console.warn('[opencode-password] failed to read opencode-pw.enc, regenerating:', err?.message || err);
    }
  }

  const password = generateHexPassword();
  try {
    if (safeStorageReady()) {
      fs.writeFileSync(p, safeStorage.encryptString(password));
    } else {
      fs.writeFileSync(p, password, { mode: 0o600 });
    }
    console.log('[opencode-password] generated new per-install opencode server password');
  } catch (err) {
    console.error('[opencode-password] failed to persist new password:', err?.message || err);
  }
  return password;
};
