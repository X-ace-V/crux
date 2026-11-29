// electron/encryption-key.js
// Per-install encryption key for the local backend. The bundled backend
// expects ENCRYPTION_KEY (32-byte hex string) in its env — used to encrypt
// per-user secrets at rest (MCP connector tokens after C19, future per-user
// API keys, etc.). Previously a global env var; now generated per install
// so two installs on the same machine can't decrypt each other's data.
//
// On first launch:
//   - Generate 32 random bytes via Node crypto
//   - Encode as hex (the format ensureEncryptionKey expects)
//   - Encrypt the hex string with safeStorage (DPAPI on Windows / Keychain
//     on macOS / libsecret on Linux — keyed to the OS user account)
//   - Write the encrypted blob to key.enc under Electron's userData dir
//     (the hidden <root>/.system subfolder in dev and packaged — see main.js)
//
// On subsequent launches: read + decrypt the blob, return the hex string.
//
// safeStorage requires app.whenReady() — only call this from main.js after
// app.whenReady fires.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';

const KEY_FILENAME = 'key.enc';
const KEY_BYTE_LENGTH = 32;

const keyPath = () => path.join(app.getPath('userData'), KEY_FILENAME);

const generateHexKey = () => crypto.randomBytes(KEY_BYTE_LENGTH).toString('hex');

const safeStorageReady = () => {
  if (safeStorage.isEncryptionAvailable()) return true;
  console.warn('[encryption-key] safeStorage encryption is not available. Encryption key will be derived from a deterministic OS-level fallback (less secure)');
  return false;
};

/**
 * Returns the per-install encryption key (32-byte hex string). Generates +
 * persists on first call; reads + decrypts on subsequent calls.
 *
 * If safeStorage is unavailable (some Linux desktops without libsecret), we
 * still generate a key but write it in cleartext. Better than crashing —
 * the file is under the user's own local app-data dir so OS-level perms
 * already restrict access.
 */
export const getOrCreateEncryptionKey = () => {
  const p = keyPath();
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
      console.warn('[encryption-key] existing key.enc is malformed. Regenerating (any encrypted MCP tokens will need to be reauthorized)');
    } catch (err) {
      console.warn('[encryption-key] failed to read key.enc, regenerating:', err?.message || err);
    }
  }

  const key = generateHexKey();
  try {
    if (safeStorageReady()) {
      fs.writeFileSync(p, safeStorage.encryptString(key));
    } else {
      fs.writeFileSync(p, key, { mode: 0o600 });
    }
    console.log('[encryption-key] generated new per-install key');
  } catch (err) {
    console.error('[encryption-key] failed to persist new key:', err?.message || err);
    // Even if write fails, return the key for this session — reauth on next
    // launch instead of refusing to boot.
  }
  return key;
};
