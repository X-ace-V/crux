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
import { getSubscriptionsSnapshot, replaceAllSubscriptions } from '../storage/subscriptions.js';
import { getConnectorsSnapshot, applyConnectorsSnapshot } from '../mcp/connectors.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { getBootstrapToken } from '../../auth/localTokenValidator.js';
import {
  generatePairingCode,
  hashPairingCode,
  deriveKeyFromCode,
  generateSyncSecret,
  syncSecretToKey,
  syncKeyId,
  encryptWithKey,
  decryptWithKey,
  type PairingPayload,
  type ConfigSyncPayload,
} from './pairingCrypto.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { opsLog } from '../../utils/opsLog.js';

const log = createLogger('DEVICE-SYNC');

const PUSH_DEBOUNCE_MS = 2_000;
const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;

// ── Desktop-side state: Crux/<slug>/cloud-sync.json ──
//
// Two slots, and the distinction is the whole bug-class fix:
//   syncSecret     — ACTIVE. The container that's actually paired holds this;
//                    every config push encrypts with it.
//   pendingSecret  — generated when a pairing code is created, NOT yet used
//                    for pushes. Promoted to active only when the cloud
//                    device proves it holds it (its catalog push reports a
//                    matching keyId). Without this split, merely OPENING the
//                    pairing modal rotated the active secret and orphaned the
//                    running container — every later push failed to decrypt.

interface DesktopSyncState {
  syncSecret: string | null;     // active
  pendingSecret?: string | null;
  pairedAt: string;
}

const desktopSyncPath = (username: string): string =>
  path.join(getUserPaths(username).userDir, 'cloud-sync.json');

const getDesktopSyncState = (username: string): DesktopSyncState | null => {
  const state = safeReadJSON<DesktopSyncState | null>(desktopSyncPath(username), null);
  return state?.syncSecret || state?.pendingSecret ? state : null;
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
 * syncSecret. The fresh secret stays PENDING — the active secret (and the
 * currently-paired container's key sync) is untouched until the new
 * container proves it claimed this pairing (see reconcileCloudSecret).
 */
export const createCloudPairing = async (username: string): Promise<CreatedPairing> => {
  const token = getBootstrapToken();
  if (!token) throw new Error('not authenticated - no bootstrap token');

  const code = generatePairingCode();
  const pendingSecret = generateSyncSecret();
  const payload: PairingPayload = {
    v: 1,
    syncSecret: pendingSecret,
    models: getModelsSnapshot(username),
    configVersion: Date.now(),
    connectors: await getConnectorsSnapshot(username),
    subscriptions: getSubscriptionsSnapshot(username),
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

  const existing = getDesktopSyncState(username);
  safeWriteJSON(desktopSyncPath(username), {
    syncSecret: existing?.syncSecret ?? null,
    pendingSecret,
    pairedAt: new Date().toISOString(),
  } satisfies DesktopSyncState);
  log.info(`cloud pairing created for ${username} (secret pending until claimed)`);
  return { code, expiresAt: body.expiresAt ?? Date.now() + 15 * 60 * 1000 };
};

/**
 * Whether this desktop has an ACTIVE cloud pairing (a container proved it
 * holds the sync secret at some point). Used to skip cloud round-trips
 * entirely for users who never paired a cloud device.
 */
export const hasActiveCloudPairing = (username: string): boolean => {
  return !!getDesktopSyncState(username)?.syncSecret;
};

export type CloudSecretStatus = 'match' | 'promoted' | 'mismatch' | 'no-cloud' | 'not-paired';

/**
 * Whether a generated pairing code is still waiting to be claimed. The
 * pairing modal uses this to know when a (re-)pair completed: pending
 * exists from code generation until SOME status poll promotes it — so
 * "pending gone + cloud online" is a race-proof success signal even when
 * the Remote tab's own poll did the promotion.
 */
export const hasPendingCloudSecret = (username: string): boolean => {
  return !!getDesktopSyncState(username)?.pendingSecret;
};

/**
 * Reconcile the desktop's secret slots against the keyId the cloud device
 * reported (via its catalog push, relayed through hosted). Called from the
 * /cloud/status route, so it runs on the Remote tab's 20s poll and the
 * pairing modal's 3s poll.
 *
 *   matches pending → the new container claimed the pairing: promote pending
 *                     to active and push a fresh snapshot with it.
 *   matches active  → steady state.
 *   matches neither → the container holds a secret this desktop no longer
 *                     has (re-pair needed). Surfaced to the UI.
 */
export const reconcileCloudSecret = (username: string, cloudKeyId: string | null): CloudSecretStatus => {
  const state = getDesktopSyncState(username);
  if (!state) return 'not-paired';
  if (!cloudKeyId) return 'no-cloud';

  if (state.pendingSecret && syncKeyId(state.pendingSecret) === cloudKeyId) {
    safeWriteJSON(desktopSyncPath(username), {
      syncSecret: state.pendingSecret,
      pendingSecret: null,
      pairedAt: state.pairedAt,
    } satisfies DesktopSyncState);
    log.info(`cloud pairing claimed - promoted pending sync secret for ${username}`);
    // The container only has the keys from the pairing payload; push the
    // current snapshot under the newly-active secret right away.
    notifyApiKeysChanged(username);
    return 'promoted';
  }
  if (state.syncSecret && syncKeyId(state.syncSecret) === cloudKeyId) {
    return 'match';
  }
  log.warn(`cloud device reports unknown sync keyId for ${username} - re-pair needed`);
  return 'mismatch';
};

// ── Desktop: push on key change ──

const pushTimers = new Map<string, NodeJS.Timeout>();

const pushConfigSnapshot = async (username: string): Promise<void> => {
  const state = getDesktopSyncState(username);
  // Push only under the ACTIVE secret — a pending one isn't proven claimed
  // yet, and encrypting with it would orphan the currently-paired container.
  if (!state?.syncSecret) return;
  const token = getBootstrapToken();
  if (!token) return;

  const payload: ConfigSyncPayload = {
    v: 1,
    models: getModelsSnapshot(username),
    version: Date.now(),
    connectors: await getConnectorsSnapshot(username),
    subscriptions: getSubscriptionsSnapshot(username),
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
  log.info(`config snapshot pushed for ${username} (v${payload.version}, ${payload.connectors?.length ?? 0} connector(s))`);
};

/**
 * Debounced "config changed, push to the cloud device" hook. Coalesces a burst
 * of changes (several keys saved, or a connector connect that writes a row then
 * marks it connected) into one full-snapshot push. The snapshot always carries
 * BOTH API keys and connectors, so either kind of change re-pushes the current
 * truth. Failures are logged and dropped: the next change (or the catch-up
 * snapshot the cloud pulls on its next connect) repairs any gap.
 */
const scheduleConfigPush = (username?: string): void => {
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

/** Registered as the apiKeys change listener on desktop. */
export const notifyApiKeysChanged = (username?: string): void => scheduleConfigPush(username);

/**
 * Called whenever the desktop's MCP connector state changes (OAuth token
 * arrives, connect / disconnect, custom MCP add / update / remove). Pushes the
 * fresh connector snapshot to the cloud device so "connect once, works on both"
 * holds. No-op on the cloud device and for users who never paired a cloud
 * device (pushConfigSnapshot self-guards on the active sync secret).
 */
export const notifyConnectorsChanged = (username?: string): void => scheduleConfigPush(username);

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
  } catch {
    // GCM auth failure = wrong syncSecret: the desktop re-paired (or another
    // desktop instance pushed) and this container holds the old secret.
    // Never apply something we can't authenticate.
    log.error(
      'config_sync decrypt failed: sync secret mismatch - the desktop re-paired without this ' +
      'container. Generate a fresh pairing code in the Crux app and restart with CRUX_PAIR_CODE set.',
    );
    opsLog('key sync secret outdated - generate a fresh pairing code in the Crux app and restart with it');
    return;
  }
  if (payload?.v !== 1 || typeof payload.models !== 'object') return;

  // Ensure the per-user dir exists — first sync can land before first message.
  fs.mkdirSync(getUserPaths(state.slug).userDir, { recursive: true });
  replaceAllProviderKeys(payload.models, state.slug);
  if (payload.subscriptions) replaceAllSubscriptions(payload.subscriptions, state.slug);
  saveCloudDeviceState({ ...state, lastConfigVersion: version });
  log.info(`config_sync v${version} applied for ${state.slug} (${Object.keys(payload.models).length} provider(s))`);
  opsLog(`API keys synced from desktop (${Object.keys(payload.models).length} provider(s))`);

  // Connectors (config + creds) ride the same envelope. Best-effort + async —
  // a failure here never blocks the (already-applied) API-key sync; the next
  // push or reconnect catch-up repairs it.
  if (Array.isArray(payload.connectors)) {
    applyConnectorsSnapshot(state.slug, payload.connectors)
      .then(() => opsLog(`connectors synced from desktop (${payload.connectors!.length})`))
      .catch((err) => log.warn(`connector sync apply failed: ${errMsg(err)}`));
  }
};
