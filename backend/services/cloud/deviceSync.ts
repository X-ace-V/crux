// services/cloud/deviceSync.ts
// Desktop ↔ cloud config synchronization (API keys today, more later).
//
// Both halves live in this one module because they share the payload shapes
// and the wire format; which half runs is decided by the device kind:
//
//   DESKTOP — owns the keys (the user edits them in the app). On any change,
//   pushes the full models.json snapshot — E2E-encrypted with the syncSecret
//   established at pairing — to hosted /api/cloud/config/push. Hosted relays
//   it live to the cloud container (config_sync SSE event) or holds the
//   newest ciphertext until the container reconnects.
//
//   CLOUD — receives config_sync events (and the catch-up snapshot hosted
//   sends on every subscribe), decrypts, and full-replaces its models.json.
//   The version counter (Date.now() at push time) makes redelivery and
//   reordering harmless: only strictly newer snapshots apply.
//
// Hosted never sees a plaintext key anywhere in this flow — see
// pairingCrypto.ts for the trust model.

import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR, getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { getModelsSnapshot, replaceAllProviderKeys } from '../storage/apiKeys.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { getBootstrapToken } from '../../auth/localTokenValidator.js';
import {
  generatePairingCode,
  hashPairingCode,
  deriveKeyFromCode,
  generateSyncSecret,
  syncSecretToKey,
  encryptWithKey,
  decryptWithKey,
  type PairingPayload,
  type ConfigSyncPayload,
} from './pairingCrypto.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('DEVICE-SYNC');

const PUSH_DEBOUNCE_MS = 2_000;
const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;

// ── Desktop-side state: Crux/<slug>/cloud-sync.json ──

interface DesktopSyncState {
  syncSecret: string;
  pairedAt: string;
}

const desktopSyncPath = (username: string): string =>
  path.join(getUserPaths(username).userDir, 'cloud-sync.json');

const getDesktopSyncState = (username: string): DesktopSyncState | null => {
  const state = safeReadJSON<DesktopSyncState | null>(desktopSyncPath(username), null);
  return state?.syncSecret ? state : null;
};

// ── Cloud-side state: Crux/cloud-device.json (root — exists before any slug) ──

export interface CloudDeviceState {
  token: string;
  userId: string;
  slug: string;
  syncSecret: string;
  lastConfigVersion: number;
}

const cloudDevicePath = (): string => path.join(CRUX_DATA_DIR, 'cloud-device.json');

export const getCloudDeviceState = (): CloudDeviceState | null => {
  const state = safeReadJSON<CloudDeviceState | null>(cloudDevicePath(), null);
  return state?.token && state?.slug ? state : null;
};

export const saveCloudDeviceState = (state: CloudDeviceState): void => {
  safeWriteJSON(cloudDevicePath(), state);
};

// ── Desktop: create a pairing (called by the local relay route) ──

export interface CreatedPairing {
  code: string;
  expiresAt: number;
}

/**
 * Generate a one-time pairing code for the user's VPS container. The code is
 * the root secret: hosted gets only sha256(code) + a blob encrypted under a
 * code-derived key, carrying the current API keys and a fresh long-term
 * syncSecret. Re-running replaces any previous pending pairing AND rotates
 * the syncSecret (the new container becomes the only one we sync to).
 */
export const createCloudPairing = async (username: string): Promise<CreatedPairing> => {
  const token = getBootstrapToken();
  if (!token) throw new Error('not authenticated - no bootstrap token');

  const code = generatePairingCode();
  const syncSecret = generateSyncSecret();
  const payload: PairingPayload = {
    v: 1,
    syncSecret,
    models: getModelsSnapshot(username),
    configVersion: Date.now(),
  };
  const payloadCiphertext = encryptWithKey(deriveKeyFromCode(code), JSON.stringify(payload));

  const response = await fetch(hostedUrl('/api/cloud/pairing/register'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ codeHash: hashPairingCode(code), payloadCiphertext }),
  });
  if (!response.ok) {
    throw new Error(`pairing register failed: ${response.status}`);
  }
  const body = await response.json() as { expiresAt?: number };

  safeWriteJSON(desktopSyncPath(username), {
    syncSecret,
    pairedAt: new Date().toISOString(),
  } satisfies DesktopSyncState);
  log.info(`cloud pairing created for ${username}`);
  return { code, expiresAt: body.expiresAt ?? Date.now() + 15 * 60 * 1000 };
};

// ── Desktop: push on key change ──

const pushTimers = new Map<string, NodeJS.Timeout>();

const pushConfigSnapshot = async (username: string): Promise<void> => {
  const state = getDesktopSyncState(username);
  if (!state) return; // user never paired a cloud device — nothing to sync
  const token = getBootstrapToken();
  if (!token) return;

  const payload: ConfigSyncPayload = {
    v: 1,
    models: getModelsSnapshot(username),
    version: Date.now(),
  };
  const ciphertext = encryptWithKey(syncSecretToKey(state.syncSecret), JSON.stringify(payload));

  const response = await fetch(hostedUrl('/api/cloud/config/push'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ciphertext, version: payload.version }),
  });
  if (!response.ok) {
    throw new Error(`config push returned ${response.status}`);
  }
  log.info(`config snapshot pushed for ${username} (v${payload.version})`);
};

/**
 * Debounced key-change hook — registered as the apiKeys change listener on
 * desktop. Saving three keys in a row produces one push. Failures are logged
 * and dropped: the next change (or the catch-up snapshot the cloud pulls on
 * its next connect) repairs any gap.
 */
export const notifyApiKeysChanged = (username?: string): void => {
  if (!username) return;
  const existing = pushTimers.get(username);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    pushTimers.delete(username);
    pushConfigSnapshot(username).catch((err) => log.warn(`config push failed for ${username}: ${errMsg(err)}`));
  }, PUSH_DEBOUNCE_MS);
  timer.unref?.();
  pushTimers.set(username, timer);
};

// ── Cloud: apply received snapshots ──

/**
 * Handle a config_sync event (live or catch-up). Strictly-newer versions
 * only — redelivery and reordering are no-ops.
 */
export const applyConfigSync = (data: { ciphertext?: unknown; version?: unknown }): void => {
  const state = getCloudDeviceState();
  if (!state) {
    log.warn('config_sync received but device is not paired - ignoring');
    return;
  }
  const version = typeof data.version === 'number' ? data.version : 0;
  if (version <= state.lastConfigVersion) {
    log.debug(`config_sync v${version} <= local v${state.lastConfigVersion} - skipping`);
    return;
  }
  if (typeof data.ciphertext !== 'string' || !data.ciphertext) return;

  let payload: ConfigSyncPayload;
  try {
    payload = JSON.parse(decryptWithKey(syncSecretToKey(state.syncSecret), data.ciphertext));
  } catch (err) {
    // Wrong syncSecret (desktop re-paired with a different container?) or a
    // corrupt blob. Never apply something we can't authenticate.
    log.error(`config_sync decrypt failed: ${errMsg(err)}`);
    return;
  }
  if (payload?.v !== 1 || typeof payload.models !== 'object') return;

  // Ensure the per-user dir exists — first sync can land before first message.
  fs.mkdirSync(getUserPaths(state.slug).userDir, { recursive: true });
  replaceAllProviderKeys(payload.models, state.slug);
  saveCloudDeviceState({ ...state, lastConfigVersion: version });
  log.info(`config_sync v${version} applied for ${state.slug} (${Object.keys(payload.models).length} provider(s))`);
};
