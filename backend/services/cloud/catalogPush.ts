// services/cloud/catalogPush.ts
// Pushes this device's project + session lists to hosted so /projects and
// /sessions asked over a channel render one merged 🖥/☁️ menu without a
// bridge round-trip. Runs on BOTH device kinds (desktop and cloud).
//
// Push triggers (all debounced into one POST):
//   - bridge stream 'ready' (fresh connect — hosted just dropped our old
//     catalog with the old subscription)
//   - after each bridged channel message (session list likely changed)
//   - a slow periodic tick, as a catch-all for changes made via the app UI
//
// Best-effort everywhere: a failed push only means slightly stale menus
// until the next trigger; the message pipeline never depends on this.

import { getBootstrapToken } from '../../auth/localTokenValidator.js';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { isCloudDevice } from '../../config/deviceKind.js';
import { getRegisteredProjects } from '../skills/projectRegistry.js';
import { getAllSessions, runWithUserDb } from '../storage/database.js';
import { getCloudDeviceState } from '../cloud/deviceSync.js';
import { syncKeyId } from '../cloud/pairingCrypto.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('CATALOG-PUSH');

const DEBOUNCE_MS = 3_000;
const PERIODIC_MS = 5 * 60 * 1000;
const MAX_SESSIONS = 10;

let debounceTimer: NodeJS.Timeout | null = null;
let periodicTimer: NodeJS.Timeout | null = null;

const buildAndPush = async (): Promise<void> => {
  const token = getBootstrapToken();
  if (!token) return;
  const claims = verifyLocalToken(token);
  if (!claims) return;
  const slug = claims.slug;

  const projects = getRegisteredProjects(slug).map((p) => ({ name: p.name }));
  let sessions: Array<{ title: string; updatedAt: number }> = [];
  try {
    const all = await runWithUserDb(slug, () => getAllSessions());
    sessions = all
      .filter((s) => !!s.title)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, MAX_SESSIONS)
      .map((s) => ({ title: s.title as string, updatedAt: new Date(s.updatedAt).getTime() }));
  } catch (err) {
    // First boot before any DB exists — push projects alone.
    log.debug(`session catalog unavailable: ${errMsg(err)}`);
  }

  // The cloud device advertises which sync secret it holds (public keyId
  // fingerprint) — the desktop reads it back via /cloud/status to promote a
  // freshly-claimed pairing secret and to detect secret mismatches.
  const cloudKeyId = isCloudDevice() ? (() => {
    const state = getCloudDeviceState();
    return state?.syncSecret ? syncKeyId(state.syncSecret) : undefined;
  })() : undefined;

  const response = await fetch(`${HOSTED_URL.replace(/\/$/, '')}/api/channels/bridge/catalog`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ projects, sessions, syncKeyId: cloudKeyId }),
  });
  if (!response.ok) throw new Error(`catalog push returned ${response.status}`);
  log.debug(`catalog pushed (${projects.length} project(s), ${sessions.length} session(s))`);
};

export const schedulePushCatalog = (delayMs: number = DEBOUNCE_MS): void => {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    buildAndPush().catch((err) => log.warn(`catalog push failed: ${errMsg(err)}`));
  }, delayMs);
  debounceTimer.unref?.();
};

export const startCatalogPush = (): void => {
  if (periodicTimer) return;
  periodicTimer = setInterval(() => schedulePushCatalog(0), PERIODIC_MS);
  periodicTimer.unref?.();
};

export const stopCatalogPush = (): void => {
  if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
};
