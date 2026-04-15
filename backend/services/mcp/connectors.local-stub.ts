// services/mcp/connectors.local-stub.ts
// Local-bundle implementation of the MCP connector service. Backs the same
// public API as services/mcp/connectors.ts (the hosted Postgres-backed
// version), but reads/writes per-user SQLite via database.upsertMcpConnection
// and friends (C16). Tokens are AES-GCM encrypted at rest with the
// per-install ENCRYPTION_KEY (C17).
//
// Swapped in at build time by esbuild.local.cjs's onResolve plugin.
//
// userId is accepted as a parameter for API compatibility with the hosted
// version, but the per-user SQLite scoping comes from AsyncLocalStorage
// (runWithUserDb / the Fastify auth hook), so we ignore the userId and
// always operate on the currently-active connection.

import { encrypt, decrypt } from '../../lib/encryption.js';
import { getAllMCPConfigs, getMCPAuthConfig } from './mcpAuth.js';
import {
  getMcpConnection,
  getAllMcpConnections,
  upsertMcpConnection,
  deleteMcpConnection,
} from '../storage/database.js';
import { createLogger } from '../../utils/logger.js';
import type { ConnectorInfo } from '../../types/mcp.js';
import type { StoredConnectorAuthData } from './connectors.js';

export type { ConnectorInfo };

const log = createLogger('MCP_CONN_LOCAL');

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

export const getAllConnectors = async (_userId: string): Promise<ConnectorInfo[]> => {
  const configs = getAllMCPConfigs();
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
  const row = getMcpConnection(id);
  return {
    id: config.id,
    name: config.name,
    connected: row?.connected ?? false,
    accountEmail: row?.accountEmail ?? null,
    connectedAt: row?.connectedAt ?? null,
  };
};

export const isConnectorConnected = async (_userId: string, id: string): Promise<boolean> => {
  return getMcpConnection(id)?.connected ?? false;
};

export const markConnectorConnected = async (
  _userId: string,
  id: string,
  accountEmail?: string | null,
): Promise<void> => {
  upsertMcpConnection({
    connectorId: id,
    connected: true,
    connectedAt: new Date().toISOString(),
    accountEmail: accountEmail ?? null,
  });
};

export const saveConnectorAuthData = async (
  _userId: string,
  id: string,
  data: StoredConnectorAuthData,
): Promise<void> => {
  const enc = safeEncrypt(data);
  if (!enc) return;
  upsertMcpConnection({
    connectorId: id,
    connected: true,
    connectedAt: new Date().toISOString(),
    authDataEnc: enc,
  });
};

export const getConnectorAuthData = async (
  _userId: string,
  id: string,
): Promise<StoredConnectorAuthData | undefined> => {
  const row = getMcpConnection(id);
  if (!row?.authDataEnc) return undefined;
  return safeDecrypt(row.authDataEnc) ?? undefined;
};

export const hasConnectorAuthData = async (_userId: string, id: string): Promise<boolean> => {
  const row = getMcpConnection(id);
  return !!row?.authDataEnc;
};

export const disconnectConnector = async (_userId: string, id: string): Promise<boolean> => {
  return deleteMcpConnection(id);
};

export const isConnectorConnectedGlobal = async (id: string): Promise<boolean> => {
  // "Global" semantics from hosted (any user connected this MCP) don't apply
  // to the per-user local DB — there's only one user's view here. Just
  // return whether THIS user's connection is active.
  return getMcpConnection(id)?.connected ?? false;
};
