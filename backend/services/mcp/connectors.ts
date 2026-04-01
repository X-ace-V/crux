// services/mcp/connectors.ts

import { prisma } from '../../lib/prisma.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { getMCPAuthConfig, getAllMCPConfigs } from './mcpAuth.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MCP_CONN');

type StoredConnectorAuthData = {
  oauthKeys?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
};

type UserConnectorRecord = Awaited<ReturnType<typeof prisma.userMcpConnection.findUnique>>;

// ── Types ──

export interface ConnectorInfo {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string | null;
  accountEmail?: string | null;
}

// ── Helpers ──

const toConnectorInfo = (
  connectorConfig: { id: string; name: string },
  connectionRecord?: UserConnectorRecord,
): ConnectorInfo => {
  return {
    id: connectorConfig.id,
    name: connectorConfig.name,
    connected: connectionRecord?.connected ?? false,
    connectedAt: connectionRecord?.connectedAt?.toISOString() ?? null,
    accountEmail: connectionRecord?.accountEmail ?? null,
  };
};

const mergeStoredAuthData = (
  existingEncryptedAuthData: string | null,
  nextAuthData: StoredConnectorAuthData,
): StoredConnectorAuthData => {
  if (!existingEncryptedAuthData) {
    return nextAuthData;
  }

  try {
    const existingAuthData = JSON.parse(decrypt(existingEncryptedAuthData));
    return { ...existingAuthData, ...nextAuthData };
  } catch {
    return nextAuthData;
  }
};

// ── Public API ──

export const getAllConnectors = async (userId: string): Promise<ConnectorInfo[]> => {
  const allConnectorConfigs = getAllMCPConfigs();
  const userConnectionRecords = await prisma.userMcpConnection.findMany({
    where: { userId },
  });

  const connectionsByConnectorId = new Map(
    userConnectionRecords.map(connectionRecord => [connectionRecord.connectorId, connectionRecord]),
  );

  return Object.values(allConnectorConfigs).map(connectorConfig =>
    toConnectorInfo(connectorConfig, connectionsByConnectorId.get(connectorConfig.id)),
  );
};

export const getConnector = async (userId: string, id: string): Promise<ConnectorInfo | null> => {
  const connectorConfig = getMCPAuthConfig(id);
  if (!connectorConfig) return null;

  const connectionRecord = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });

  return toConnectorInfo(connectorConfig, connectionRecord);
};

export const isConnectorConnected = async (userId: string, id: string): Promise<boolean> => {
  const connectionRecord = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });
  return connectionRecord?.connected ?? false;
};

export const markConnectorConnected = async (
  userId: string,
  id: string,
  accountInfo?: string,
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

export const saveConnectorAuthData = async (
  userId: string,
  id: string,
  authData: StoredConnectorAuthData,
): Promise<void> => {
  const existingConnection = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });
  const mergedAuthData = mergeStoredAuthData(existingConnection?.authDataEnc ?? null, authData);
  const encryptedAuthData = encrypt(JSON.stringify(mergedAuthData));

  await prisma.userMcpConnection.upsert({
    where: { userId_connectorId: { userId, connectorId: id } },
    create: {
      userId,
      connectorId: id,
      connected: false,
      authDataEnc: encryptedAuthData,
    },
    update: {
      authDataEnc: encryptedAuthData,
    },
  });
  log.debug(`Saved auth data for ${id} (user ${userId})`);
};

export const getConnectorAuthData = async (
  userId: string,
  id: string,
): Promise<StoredConnectorAuthData | undefined> => {
  const connectionRecord = await prisma.userMcpConnection.findUnique({
    where: { userId_connectorId: { userId, connectorId: id } },
  });

  if (!connectionRecord?.authDataEnc) return undefined;

  try {
    return JSON.parse(decrypt(connectionRecord.authDataEnc));
  } catch (error) {
    log.error(`Failed to decrypt auth data for ${id}:`, error);
    return undefined;
  }
};

export const hasConnectorAuthData = async (userId: string, id: string): Promise<boolean> => {
  const authData = await getConnectorAuthData(userId, id);
  return !!(authData?.oauthKeys && authData?.credentials);
};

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

// ── Global Checks ──

export const isConnectorConnectedGlobal = async (id: string): Promise<boolean> => {
  const connectionRecord = await prisma.userMcpConnection.findFirst({
    where: { connectorId: id, connected: true },
  });
  return !!connectionRecord;
};
