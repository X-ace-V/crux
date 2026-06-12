// services/mcp/connectors.ts
// Per-user MCP connection state. Runtime-aware:
//
//   - LOCAL  (CRUX_RUNTIME=local) → reads/writes per-user SQLite via the
//     mcp_connections table (database.upsertMcpConnection / friends from C16).
//     auth_data_enc is AES-GCM encrypted with the per-install ENCRYPTION_KEY.
//   - HOSTED (CRUX_RUNTIME=hosted or unset) → no-op. OAuth callbacks on hosted
//     enqueue tokens via enqueueOAuthDelivery; the user's local backend drains
//     and persists. Hosted never holds connector state at rest.
//
// One file with both branches (rather than a stub-swap) so dev (tsx, no
// esbuild) and prod (bundled) behave identically without depending on the
// build-time forbidden-imports plugin.

import { encrypt, decrypt } from '../../lib/encryption.js';
import { isLocalRuntime } from '../../config/runtime.js';
import {
  getMCPAuthConfig,
  getAllMCPConfigs,
  isCloudCapableConnector,
  getCustomMCPs,
  initCustomMCPs,
  upsertSyncedCustomMCP,
  removeSyncedCustomMCP,
} from './mcpAuth.js';
import {
  getMcpConnection,
  getAllMcpConnections,
  upsertMcpConnection,
  deleteMcpConnection,
  runWithUserDb,
} from '../storage/database.js';
import { createLogger } from '../../utils/logger.js';
import type { ConnectorInfo, CustomMCPConfig } from '../../types/mcp.js';

export type { ConnectorInfo };

// Preserved from the original Prisma-backed impl so call sites that destructure
// authData.credentials.accessToken / .apiKey / .mcpUrl still typecheck.
export type StoredConnectorAuthData = {
  oauthKeys?: Record<string, unknown>;
  credentials?: {
    apiKey?: string;
    mcpUrl?: string;
    accessToken?: string;
    refreshToken?: string;
    tokenType?: string;
    expiresAt?: number;
    dcrClientId?: string;
    dcrClientSecret?: string;
    tokenEndpoint?: string;
    [key: string]: unknown;
  };
  // BYOK extras (Google Workspace): the user's own OAuth client + the
  // capability map computed by preflight. Both live inside the same encrypted
  // blob so we don't have to touch the SQLite schema for one connector.
  byok?: {
    clientId?: string;
    clientSecret?: string;
  };
  capabilities?: Record<string, { status: string; message: string; fixUrl?: string }>;
};

const log = createLogger('MCP_CONN');

// ── Helpers ──

const safeEncrypt = (data: StoredConnectorAuthData): string | null => {
  try {
    return encrypt(JSON.stringify(data));
  } catch (err) {
    log.error('Failed to encrypt connector auth data:', (err as Error)?.message);
    return null;
  }
};

const safeDecrypt = (blob: string | null): StoredConnectorAuthData | null => {
  if (!blob) return null;
  try {
    return JSON.parse(decrypt(blob));
  } catch (err) {
    log.error('Failed to decrypt connector auth data:', (err as Error)?.message);
    return null;
  }
};

const mergeAuthData = (
  existing: string | null,
  next: StoredConnectorAuthData,
): StoredConnectorAuthData => {
  if (!existing) return next;
  const decoded = safeDecrypt(existing);
  if (!decoded) return next;
  return {
    ...decoded,
    ...next,
    credentials: { ...(decoded.credentials || {}), ...(next.credentials || {}) },
    oauthKeys: { ...(decoded.oauthKeys || {}), ...(next.oauthKeys || {}) },
    byok: { ...(decoded.byok || {}), ...(next.byok || {}) },
    // capabilities is a snapshot — let `next` overwrite wholesale when provided,
    // otherwise keep the previous map intact.
    capabilities: next.capabilities ?? decoded.capabilities,
  };
};

// ── Public API ──

export const getAllConnectors = async (_userId: string): Promise<ConnectorInfo[]> => {
  const configs = getAllMCPConfigs();
  if (!isLocalRuntime()) {
    return Object.values(configs).map((c) => ({
      id: c.id,
      name: c.name,
      connected: false,
      accountEmail: null,
      connectedAt: null,
    }));
  }
  const rows = getAllMcpConnections();
  const rowMap = new Map(rows.map((r) => [r.connectorId, r]));
  return Object.values(configs).map((c) => {
    const row = rowMap.get(c.id);
    return {
      id: c.id,
      name: c.name,
      connected: row?.connected ?? false,
      accountEmail: row?.accountEmail ?? null,
      connectedAt: row?.connectedAt ?? null,
    };
  });
};

export const getConnector = async (_userId: string, id: string): Promise<ConnectorInfo | null> => {
  const config = getMCPAuthConfig(id);
  if (!config) return null;
  const base = { id: config.id, name: config.name };
  if (!isLocalRuntime()) {
    return { ...base, connected: false, accountEmail: null, connectedAt: null };
  }
  const row = getMcpConnection(id);
  return {
    ...base,
    connected: row?.connected ?? false,
    accountEmail: row?.accountEmail ?? null,
    connectedAt: row?.connectedAt ?? null,
  };
};

export const isConnectorConnected = async (_userId: string, id: string): Promise<boolean> => {
  if (!isLocalRuntime()) return false;
  return getMcpConnection(id)?.connected ?? false;
};

export const markConnectorConnected = async (
  _userId: string,
  id: string,
  accountEmail?: string | null,
): Promise<void> => {
  if (!isLocalRuntime()) {
    // Hosted: OAuth flow's enqueueOAuthDelivery handles state hand-off.
    return;
  }
  upsertMcpConnection({
    connectorId: id,
    connected: true,
    connectedAt: new Date().toISOString(),
    accountEmail: accountEmail ?? null,
  });
  log.debug(`${id} marked connected`);
};

export const saveConnectorAuthData = async (
  _userId: string,
  id: string,
  authData: StoredConnectorAuthData,
  options: { markConnected?: boolean } = {},
): Promise<void> => {
  if (!isLocalRuntime()) return;
  const existing = getMcpConnection(id)?.authDataEnc ?? null;
  const merged = mergeAuthData(existing, authData);
  const enc = safeEncrypt(merged);
  if (!enc) return;
  // BYOK saves (Google Client ID/Secret without tokens) explicitly pass
  // `markConnected: false` — having BYOK keys is preparation, not a working
  // connection. Existing call sites default to true so nothing else changes.
  const markConnected = options.markConnected ?? true;
  const existingRow = getMcpConnection(id);
  upsertMcpConnection({
    connectorId: id,
    connected: markConnected ? true : (existingRow?.connected ?? false),
    connectedAt: markConnected
      ? new Date().toISOString()
      : (existingRow?.connectedAt ?? null),
    authDataEnc: enc,
  });
  log.debug(`Saved auth data for ${id}`);
};

export const getConnectorAuthData = async (
  _userId: string,
  id: string,
): Promise<StoredConnectorAuthData | undefined> => {
  if (!isLocalRuntime()) return undefined;
  const row = getMcpConnection(id);
  if (!row?.authDataEnc) return undefined;
  return safeDecrypt(row.authDataEnc) ?? undefined;
};

export const hasConnectorAuthData = async (_userId: string, id: string): Promise<boolean> => {
  if (!isLocalRuntime()) return false;
  return !!getMcpConnection(id)?.authDataEnc;
};

export const disconnectConnector = async (_userId: string, id: string): Promise<boolean> => {
  if (!isLocalRuntime()) return false;
  return deleteMcpConnection(id);
};

export const isConnectorConnectedGlobal = async (id: string): Promise<boolean> => {
  if (!isLocalRuntime()) return false;
  return getMcpConnection(id)?.connected ?? false;
};

// ── Desktop ↔ cloud connector sync ──
//
// One connector's state as it travels (E2E-encrypted) from the desktop to the
// cloud device. authData is the DECRYPTED blob — it rides inside the
// syncSecret-encrypted config_sync envelope (pairingCrypto), never plaintext on
// the wire, and the cloud re-encrypts it with its own ENCRYPTION_KEY at rest.
// `custom` carries the connector definition for user-added (custom) MCPs so the
// cloud can register it before connecting.

export interface ConnectorSyncEntry {
  connectorId: string;
  connected: boolean;
  accountEmail: string | null;
  connectedAt: string | null;
  authData: StoredConnectorAuthData | null;
  custom?: CustomMCPConfig;
}

/**
 * Desktop: snapshot every cloud-capable connector (config + decrypted creds)
 * for the next config_sync push. Machine-bound connectors (computer-use,
 * Chrome, local-stdio custom MCPs) are filtered out — they never sync.
 */
export const getConnectorsSnapshot = async (username: string): Promise<ConnectorSyncEntry[]> => {
  if (!isLocalRuntime()) return [];
  // Ensure custom MCP defs are registered so isCloudCapableConnector resolves
  // them, and build an id→def map to attach to each custom connector's entry.
  initCustomMCPs(username);
  const customById = new Map(getCustomMCPs(username).map((c) => [c.id, c]));

  return runWithUserDb(username, () => {
    const entries: ConnectorSyncEntry[] = [];
    for (const row of getAllMcpConnections()) {
      if (!isCloudCapableConnector(row.connectorId)) continue;
      entries.push({
        connectorId: row.connectorId,
        connected: row.connected,
        accountEmail: row.accountEmail,
        connectedAt: row.connectedAt,
        authData: safeDecrypt(row.authDataEnc),
        custom: customById.get(row.connectorId),
      });
    }
    return entries;
  });
};

/**
 * Cloud: full-replace this device's cloud-capable connector state from a
 * desktop snapshot. Re-encrypts creds with the cloud's own key, registers any
 * custom MCP defs, and reconcile-deletes connectors the desktop dropped
 * (disconnect / remove propagation). The desktop is the single writer, so this
 * never merges — it mirrors.
 */
export const applyConnectorsSnapshot = async (slug: string, entries: ConnectorSyncEntry[]): Promise<void> => {
  if (!isLocalRuntime()) return;
  await runWithUserDb(slug, () => {
    const keep = new Set<string>();
    for (const entry of entries) {
      keep.add(entry.connectorId);
      if (entry.custom) upsertSyncedCustomMCP(slug, entry.custom);
      const enc = entry.authData ? safeEncrypt(entry.authData) : null;
      upsertMcpConnection({
        connectorId: entry.connectorId,
        connected: entry.connected,
        connectedAt: entry.connectedAt,
        accountEmail: entry.accountEmail,
        authDataEnc: enc,
      });
    }
    // Drop cloud-capable connectors the desktop no longer has. Never touch a
    // localOnly row (there shouldn't be one on cloud, but stay defensive).
    for (const row of getAllMcpConnections()) {
      if (keep.has(row.connectorId)) continue;
      if (!isCloudCapableConnector(row.connectorId)) continue;
      deleteMcpConnection(row.connectorId);
      removeSyncedCustomMCP(slug, row.connectorId);
    }
    log.info(`applied connector sync: ${entries.length} connector(s)`);
  });
};
