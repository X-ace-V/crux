// electron/auth-secret.js
// Per-install random secrets for the local backend: the better-auth secret and
// the local install token (CRUX_LOCAL_TOKEN) that authenticates the renderer.
//
// Better-auth secret: The bundled backend
// signs the MCP custom-OAuth `state` JWT with BETTER_AUTH_SECRET (see
// services/mcp/mcpAuth.ts). The local runtime otherwise treats this secret as
// optional (config/env.ts skips it for CRUX_RUNTIME=local), so without this the
// only OAuth connector that mints its own state — Google Workspace — fails with
// "BETTER_AUTH_SECRET must be set to a 32+ character random string".
//
// Same lifecycle + safeStorage protection as encryption-key.js:
//   - First launch: generate 32 random bytes, hex-encode (64 chars, satisfies
//     the >=32 char check), encrypt with safeStorage, write to auth-secret.enc
//     under Electron's userData dir.
//   - Subsequent launches: read + decrypt the blob.
//
// safeStorage requires app.whenReady() — only call this from main.js after
// app.whenReady fires.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';

const SECRET_BYTE_LENGTH = 32;

const secretPath = (filename) => path.join(app.getPath('userData'), filename);

const generateHexSecret = () => crypto.randomBytes(SECRET_BYTE_LENGTH).toString('hex');

const safeStorageReady = () => {
  if (safeStorage.isEncryptionAvailable()) return true;
  console.warn('[auth-secret] safeStorage encryption is not available. Auth secret will be stored via a deterministic OS-level fallback (less secure)');
  return false;
};

/**
 * Returns the per-install better-auth secret (32-byte hex string, 64 chars).
 * Generates + persists on first call; reads + decrypts on subsequent calls.
 *
 * Regenerating the secret invalidates any in-flight OAuth `state` JWTs, which
 * only affects an OAuth handshake that spans the regeneration — a rare edge,
 * handled by the user simply retrying Connect. Long-lived tokens are encrypted
 * with the separate ENCRYPTION_KEY, so they are unaffected.
 */
export const getOrCreateBetterAuthSecret = () => getOrCreateSecret('auth-secret.enc');

// Local install token: the backend accepts a request only if it carries this
// (Authorization: Bearer, or ?token= on GET). Regenerating it just means the
// next launch uses a new one — main hands it to both backend and renderer.
export const getOrCreateLocalToken = () => getOrCreateSecret('local-token.enc');

const getOrCreateSecret = (filename) => {
  const p = secretPath(filename);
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
      console.warn(`[auth-secret] existing ${filename} is malformed. Regenerating`);
    } catch (err) {
      console.warn(`[auth-secret] failed to read ${filename}, regenerating:`, err?.message || err);
    }
  }

  const secret = generateHexSecret();
  try {
    if (safeStorageReady()) {
      fs.writeFileSync(p, safeStorage.encryptString(secret));
    } else {
      fs.writeFileSync(p, secret, { mode: 0o600 });
    }
    console.log(`[auth-secret] generated new per-install secret ${filename}`);
  } catch (err) {
    console.error(`[auth-secret] failed to persist ${filename}:`, err?.message || err);
    // Even if write fails, return the secret for this session — a fresh one on
    // next launch is fine (only in-flight OAuth states are affected).
  }
  return secret;
};
