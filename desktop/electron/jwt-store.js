// electron/jwt-store.js
// Persists the hosted-issued JWT in the OS keychain via Electron's
// safeStorage API. Wraps a JSON file (auth.enc) under Electron's userData that
// holds the encrypted blob — encryption is keyed to the user's OS
// account (DPAPI on Windows, Keychain on macOS, libsecret on Linux),
// so copying auth.enc to another machine yields nothing useful.
//
// safeStorage requires app.whenReady() — only call from main process
// hooks that fire after ready (or wrap callers in app.whenReady().then).

import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';

const STORE_FILENAME = 'auth.enc';

const storePath = () => path.join(app.getPath('userData'), STORE_FILENAME);

const safeStorageReady = () => {
  if (safeStorage.isEncryptionAvailable()) return true;
  console.warn('[jwt-store] safeStorage encryption is not available on this system. JWT will not be persisted');
  return false;
};

export const readJwt = () => {
  try {
    const p = storePath();
    if (!fs.existsSync(p)) return null;
    if (!safeStorageReady()) return null;
    const blob = fs.readFileSync(p);
    return safeStorage.decryptString(blob);
  } catch (err) {
    console.warn('[jwt-store] failed to read JWT:', err?.message || err);
    return null;
  }
};

export const writeJwt = (token) => {
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('writeJwt: token must be a non-empty string');
  }
  if (!safeStorageReady()) return false;
  try {
    const blob = safeStorage.encryptString(token);
    const p = storePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, blob);
    return true;
  } catch (err) {
    console.warn('[jwt-store] failed to write JWT:', err?.message || err);
    return false;
  }
};

export const clearJwt = () => {
  try {
    const p = storePath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return true;
  } catch (err) {
    console.warn('[jwt-store] failed to clear JWT:', err?.message || err);
    return false;
  }
};
