// services/channels/catalogRegistry.ts
// Hosted-side cache of each device's project + session lists, so /projects
// and /sessions asked over a channel can render ONE merged menu labeled
// 🖥 Desktop / ☁️ Cloud without bridging the command anywhere first.
//
// Devices push their catalog (POST /api/channels/bridge/catalog) right after
// their bridge subscription is ready, and again whenever it changes (project
// registered, session created/renamed). In-memory only: a catalog is exactly
// as fresh as the device's SSE connection, and rendering only ever shows
// catalogs of devices that are CURRENTLY online — so persisting them would
// just create stale-data bugs. Hosted restart → devices reconnect → re-push.
//
// Old desktop builds never push a catalog. The /projects and /sessions
// interception in channelRouter falls back to legacy bridging when the
// routed device has no catalog, so nothing breaks for them.

import type { DeviceKind } from '../../config/deviceKind.js';

export interface CatalogProject {
  name: string;
}

export interface CatalogSession {
  title: string;
  updatedAt: number;
}

export interface DeviceCatalog {
  projects: CatalogProject[];
  sessions: CatalogSession[];
  // Cloud devices only: public fingerprint of the sync secret they hold.
  // Relayed to the desktop via /cloud/status for pairing promotion and
  // mismatch detection (services/cloud/deviceSync.ts).
  syncKeyId?: string;
  updatedAt: number;
}

const MAX_PROJECTS = 50;
const MAX_SESSIONS = 10;
const MAX_NAME_LENGTH = 120;
const KEY_ID_RE = /^[0-9a-f]{12}$/;

const catalogs = new Map<string, Map<DeviceKind, DeviceCatalog>>();

// Defensive sanitization — the payload comes from a device the user controls,
// but it gets rendered into menus for channel users, so cap sizes hard.
const sanitize = (raw: unknown): DeviceCatalog => {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const projects = (Array.isArray(obj.projects) ? obj.projects : [])
    .filter((p): p is { name: string } => !!p && typeof (p as any).name === 'string')
    .slice(0, MAX_PROJECTS)
    .map((p) => ({ name: p.name.slice(0, MAX_NAME_LENGTH) }));
  const sessions = (Array.isArray(obj.sessions) ? obj.sessions : [])
    .filter((s): s is { title: string; updatedAt?: number } => !!s && typeof (s as any).title === 'string')
    .slice(0, MAX_SESSIONS)
    .map((s) => ({ title: s.title.slice(0, MAX_NAME_LENGTH), updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0 }));
  const syncKeyId = typeof obj.syncKeyId === 'string' && KEY_ID_RE.test(obj.syncKeyId) ? obj.syncKeyId : undefined;
  return { projects, sessions, syncKeyId, updatedAt: Date.now() };
};

export const setDeviceCatalog = (cruxUserId: string, kind: DeviceKind, raw: unknown): void => {
  let byKind = catalogs.get(cruxUserId);
  if (!byKind) {
    byKind = new Map();
    catalogs.set(cruxUserId, byKind);
  }
  byKind.set(kind, sanitize(raw));
};

export const getDeviceCatalog = (cruxUserId: string, kind: DeviceKind): DeviceCatalog | null => {
  return catalogs.get(cruxUserId)?.get(kind) ?? null;
};

export const clearDeviceCatalog = (cruxUserId: string, kind: DeviceKind): void => {
  const byKind = catalogs.get(cruxUserId);
  if (!byKind) return;
  byKind.delete(kind);
  if (byKind.size === 0) catalogs.delete(cruxUserId);
};
