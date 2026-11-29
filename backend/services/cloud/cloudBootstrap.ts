// services/cloud/cloudBootstrap.ts
// Boot sequence for the CLOUD device kind (headless container on the user's
// own Linux VPS). Two phases:
//
//   prepareCloudEnvironment() — BEFORE ensureEncryptionKey(): on desktop,
//   Electron injects ENCRYPTION_KEY from safeStorage; a container has no
//   Electron, so we generate one once and persist it next to the data dir
//   (the VPS disk is the user's own trust boundary, same as the desktop's
//   models.json).
//
//   activateCloudDevice() — AFTER the server is listening: redeem the
//   pairing code (CRUX_PAIR_CODE env, printed by the desktop app) into a
//   90-day device JWT + the E2E pairing payload (API keys + syncSecret),
//   persist everything, install the JWT as the bootstrap token — which is
//   the same signal Electron's set-token gives the desktop backend, so the
//   bridge consumer, OAuth drain, analytics forwarder etc. all start
//   exactly as they do on desktop. Then keep the JWT fresh with a weekly
//   refresh so a long-running VPS never silently expires.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { CRUX_DATA_DIR, getUserPaths } from '../../config.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { setBootstrapToken } from '../../auth/localTokenValidator.js';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import { replaceAllProviderKeys } from '../storage/apiKeys.js';
import { replaceAllSubscriptions } from '../storage/subscriptions.js';
import { applyConnectorsSnapshot } from '../mcp/connectors.js';
import {
  getCloudDeviceState,
  saveCloudDeviceState,
  type CloudDeviceState,
} from './deviceSync.js';
import {
  hashPairingCode,
  deriveKeyFromCode,
  decryptWithKey,
  type PairingPayload,
} from './pairingCrypto.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { opsLog } from '../../utils/opsLog.js';
import { backendSecret, setBackendSecret } from '../../config/env.js';

const log = createLogger('CLOUD-BOOT');

// Daily (was weekly): refresh needs a still-valid token, so every successful
// refresh pushes the 90-day expiry horizon back out. The tighter the cadence,
// the more downtime a container can absorb before its token dies for good.
const TOKEN_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
// A failed refresh retries hourly instead of waiting the full interval —
// persistent failure is a countdown to a dead token that needs re-pairing.
const TOKEN_REFRESH_RETRY_MS = 60 * 60 * 1000;
const ENCRYPTION_KEY_FILE = '.encryption-key';

let refreshTimer: NodeJS.Timeout | null = null;

const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;

/**
 * Generate-or-load the per-install ENCRYPTION_KEY (MCP credential envelope).
 * Must run before ensureEncryptionKey(). No-op when the env var is already
 * set (operator chose to manage it themselves).
 */
export const prepareCloudEnvironment = (): void => {
  if (backendSecret('ENCRYPTION_KEY')) return;
  fs.mkdirSync(CRUX_DATA_DIR, { recursive: true });
  const keyPath = path.join(CRUX_DATA_DIR, ENCRYPTION_KEY_FILE);
  let key: string | null = null;
  try {
    key = fs.readFileSync(keyPath, 'utf8').trim() || null;
  } catch { /* first boot */ }
  if (!key || !/^[0-9a-fA-F]{64}$/.test(key)) {
    key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyPath, key, { mode: 0o600 });
    log.info('Generated persistent ENCRYPTION_KEY for this container');
  }
  setBackendSecret('ENCRYPTION_KEY', key);
};

// ── Pairing claim ──

const claimPairing = async (code: string): Promise<CloudDeviceState> => {
  const response = await fetch(hostedUrl('/api/cloud/pairing/claim'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeHash: hashPairingCode(code) }),
  });
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? 'pairing code not found or expired - generate a fresh one in the Crux desktop app'
        : `pairing claim failed with ${response.status}`,
    );
  }
  const body = await response.json() as {
    token: string; userId: string; slug: string; payloadCiphertext: string;
  };

  let payload: PairingPayload;
  try {
    payload = JSON.parse(decryptWithKey(deriveKeyFromCode(code), body.payloadCiphertext));
  } catch {
    throw new Error('pairing payload decrypt failed - the code was mistyped or reused');
  }
  if (payload?.v !== 1 || !payload.syncSecret) {
    throw new Error('pairing payload has an unexpected shape');
  }

  // Seed the API keys the desktop snapshot carried, then persist the device
  // identity. From here on, config_sync keeps the keys current.
  fs.mkdirSync(getUserPaths(body.slug).userDir, { recursive: true });
  replaceAllProviderKeys(payload.models ?? {}, body.slug);
  replaceAllSubscriptions(payload.subscriptions ?? {}, body.slug);

  // Seed cloud-capable MCP connectors (config + creds) from the same payload so
  // a freshly paired container can use them immediately. Best-effort: a failure
  // here doesn't block pairing — the first config_sync push backfills them.
  if (Array.isArray(payload.connectors) && payload.connectors.length > 0) {
    try {
      await applyConnectorsSnapshot(body.slug, payload.connectors);
    } catch (err) {
      log.warn(`initial connector seed failed: ${errMsg(err)}`);
    }
  }

  const state: CloudDeviceState = {
    token: body.token,
    userId: body.userId,
    slug: body.slug,
    syncSecret: payload.syncSecret,
    lastConfigVersion: payload.configVersion ?? 0,
  };
  saveCloudDeviceState(state);
  log.startup(`Paired as cloud device for ${body.slug}`);
  opsLog('paired to your Crux account');
  return state;
};

// ── Token refresh ──

const refreshToken = async (): Promise<void> => {
  const state = getCloudDeviceState();
  if (!state) return;
  const response = await fetch(hostedUrl('/api/cloud/token/refresh'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` },
    // Fastify 400s a json content-type with an empty body — send an empty object.
    body: '{}',
  });
  if (!response.ok) throw new Error(`token refresh returned ${response.status}`);
  const body = await response.json() as { token?: string };
  if (!body.token) throw new Error('token refresh returned no token');
  saveCloudDeviceState({ ...state, token: body.token });
  setBootstrapToken(body.token);
  log.info('Cloud device token refreshed');
};

/**
 * Pair (first boot) or restore (every boot) the cloud device identity, then
 * install the JWT as the bootstrap token. Returns false when the container
 * is not paired yet AND no CRUX_PAIR_CODE was provided — the server stays up
 * so the operator can read the log line telling them what to do.
 */
export const activateCloudDevice = async (): Promise<boolean> => {
  let state = getCloudDeviceState();
  const code = (process.env.CRUX_PAIR_CODE || '').trim();

  // A redeemable pair code always wins over stored identity — that's how
  // re-pairing works on a persistent data volume: restart with a fresh code
  // and the new identity + sync secret replace the old ones, while sessions,
  // projects and files in the data dir stay untouched. After a successful
  // claim the code is consumed, so every LATER restart with the same env var
  // gets a 404 here and falls back to the stored identity — by design.
  if (code) {
    try {
      state = await claimPairing(code);
    } catch (err) {
      if (!state) {
        log.error(`Pairing failed: ${errMsg(err)}`);
        opsLog('pairing code invalid or expired - generate a fresh one in the Crux app and restart');
        return false;
      }
      log.info('CRUX_PAIR_CODE not redeemable (already used or expired) - continuing with stored device identity');
    }
  }

  if (!state) {
    log.error('Not paired: set CRUX_PAIR_CODE=<code from the Crux desktop app> and restart the container.');
    opsLog('not paired: set CRUX_PAIR_CODE=<code from the Crux app> and restart');
    return false;
  }

  if (!verifyLocalToken(state.token)) {
    // Expired or unverifiable (e.g. container archived for >90 days). A
    // refresh needs a valid token, so the only way back is re-pairing.
    log.error('Stored device token is expired or invalid - re-pair: generate a new code in the Crux desktop app and restart with CRUX_PAIR_CODE set.');
    opsLog('device token expired - generate a fresh pairing code in the Crux app and restart');
    return false;
  }

  setBootstrapToken(state.token);

  // Refresh now (picks up paid-status changes since last boot), then daily,
  // dropping to hourly retries while refreshes fail.
  refreshToken().catch((err) => log.warn(`initial token refresh failed: ${errMsg(err)}`));
  scheduleTokenRefresh(TOKEN_REFRESH_INTERVAL_MS);
  return true;
};

const scheduleTokenRefresh = (delayMs: number): void => {
  refreshTimer = setTimeout(async () => {
    try {
      await refreshToken();
      scheduleTokenRefresh(TOKEN_REFRESH_INTERVAL_MS);
    } catch (err) {
      log.warn(
        `token refresh failed - retrying in ${TOKEN_REFRESH_RETRY_MS / 60_000} min ` +
        `(if this persists the token expires and the container needs re-pairing): ${errMsg(err)}`,
      );
      scheduleTokenRefresh(TOKEN_REFRESH_RETRY_MS);
    }
  }, delayMs);
  refreshTimer.unref?.();
};

// On-demand refresh, throttled — the bridge consumer calls this when hosted
// rejects the token (401). Heals a near-expiry token immediately; a token
// already past expiry still 401s here and the container must be re-paired.
let lastOnDemandRefreshAt = 0;
const ON_DEMAND_REFRESH_THROTTLE_MS = 10 * 60_000;
export const attemptTokenRefreshNow = async (): Promise<void> => {
  if (Date.now() - lastOnDemandRefreshAt < ON_DEMAND_REFRESH_THROTTLE_MS) return;
  lastOnDemandRefreshAt = Date.now();
  try {
    await refreshToken();
    log.info('on-demand token refresh succeeded after auth rejection');
  } catch (err) {
    log.warn(`on-demand token refresh failed: ${errMsg(err)}`);
  }
};

export const deactivateCloudDevice = (): void => {
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
};
