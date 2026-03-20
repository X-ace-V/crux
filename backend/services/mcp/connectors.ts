// services/mcp/connectors.ts
// MCP connector state — per-user connections in Neon, metadata from static registry

import { prisma } from '../../lib/prisma.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { getMCPAuthConfig, getAllMCPConfigs } from './mcpAuth.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MCP_CONN');

// --- Types ---

export interface ConnectorInfo {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string | null;
  accountEmail?: string | null;
  // NOTE: authData is NOT exposed in this type — it stays encrypted in Neon
}

// --- Public API ---

/**
 * Get all connectors for a user.
 * Merges static registry with per-user connection state from DB.
 */
export const getAllConnectors = async (userId: string): Promise<ConnectorInfo[]> => {
  const allConfigs = getAllMCPConfigs();
  const userConnections = await prisma.userMcpConnection.findMany({
    where: { userId },
  });

  const connMap = new Map(userConnections.map(c => [c.connectorId, c]));

  return Object.values(allConfigs).map(config => {
    const conn = connMap.get(config.id);
    return {
      id: config.id,
      name: config.name,
      connected: conn?.connected ?? false,
      connectedAt: conn?.connectedAt?.toISOString() ?? null,
      accountEmail: conn?.accountEmail ?? null,
    };
  });
};

/**
 * Get a single connector's status for a user.
 */
export const getConnector = async (userId: string, id: string): Promise<ConnectorInfo | null> => {
  const config = getMCPAuthConfig(id);
  if (!config) return null;

  const conn = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });

  return {
    id: config.id,
    name: config.name,
    connected: conn?.connected ?? false,
    connectedAt: conn?.connectedAt?.toISOString() ?? null,
    accountEmail: conn?.accountEmail ?? null,
  };
};

/**
 * Check if a connector is connected for a user.
 */
export const isConnectorConnected = async (userId: string, id: string): Promise<boolean> => {
  const conn = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });
  return conn?.connected ?? false;
};

/**
 * Mark a connector as connected (after MCP OAuth via OpenCode).
 */
export const markConnectorConnected = async (
  userId: string,
  id: string,
  accountInfo?: string
): Promise<void> => {
  await prisma.userMcpConnection.upsert({
    where: { userId_connectorId: { userId, connectorId: id } },
    create: {
      userId,
      connectorId: id,
      connected: true,
      connectedAt: new Date(),
      accountEmail: accountInfo ?? null,
    },
    update: {
      connected: true,
      connectedAt: new Date(),
      accountEmail: accountInfo ?? undefined,
    },
  });
  log.debug(`${id} marked as connected for user ${userId}`);
};

/**
 * Save auth data (credentials) for a connector, encrypted.
 */
export const saveConnectorAuthData = async (
  userId: string,
  id: string,
  authData: { oauthKeys?: Record<string, unknown>; credentials?: Record<string, unknown> }
): Promise<void> => {
  // Merge with existing auth data if present
  const existing = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });

  let merged = authData;
  if (existing?.authDataEnc) {
    try {
      const existingData = JSON.parse(decrypt(existing.authDataEnc));
      merged = { ...existingData, ...authData };
    } catch {
      // If decrypt fails, overwrite
    }
  }

  const encrypted = encrypt(JSON.stringify(merged));

  await prisma.userMcpConnection.upsert({
    where: { userId_connectorId: { userId, connectorId: id } },
    create: {
      userId,
      connectorId: id,
      connected: false,
      authDataEnc: encrypted,
    },
    update: {
      authDataEnc: encrypted,
    },
  });
  log.debug(`Saved auth data for ${id} (user ${userId})`);
};

/**
 * Get auth data for a connector (decrypted).
 */
export const getConnectorAuthData = async (
  userId: string,
  id: string
): Promise<{ oauthKeys?: Record<string, unknown>; credentials?: Record<string, unknown> } | undefined> => {
  const conn = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });

  if (!conn?.authDataEnc) return undefined;

  try {
    return JSON.parse(decrypt(conn.authDataEnc));
  } catch (err) {
    log.error(`Failed to decrypt auth data for ${id}:`, err);
    return undefined;
  }
};

/**
 * Check if a connector has auth data stored.
 */
export const hasConnectorAuthData = async (userId: string, id: string): Promise<boolean> => {
  const authData = await getConnectorAuthData(userId, id);
  return !!(authData?.oauthKeys && authData?.credentials);
};

/**
 * Disconnect a connector for a user.
 */
export const disconnectConnector = async (userId: string, id: string): Promise<boolean> => {
  try {
    await prisma.userMcpConnection.update({
      where: { userId_connectorId: { userId, connectorId: id } },
      data: {
        connected: false,
        connectedAt: null,
        accountEmail: null,
        authDataEnc: null,
      },
    });
    log.info(`${id} disconnected for user ${userId}`);
    return true;
  } catch {
    return false;
  }
};

// ============================================
// Legacy global check — for boot-time code without userId
// ============================================

/**
 * Check if a connector is connected by ANY user (for server startup).
 */
export const isConnectorConnectedGlobal = async (id: string): Promise<boolean> => {
  const conn = await prisma.userMcpConnection.findFirst({
    where: { connectorId: id, connected: true },
  });
  return !!conn;
};
