// services/mcp/connectors.local-stub.ts
// Local-bundle replacement for services/mcp/connectors.ts. The real connectors
// module reads/writes to the hosted Postgres `UserMcpConnection` table via
// Prisma — which we cannot ship. C16–C19 will replace this stub with the real
// SQLite-backed implementation; for now everything returns "no connector".
//
// Swapped in at build time by esbuild.local.cjs's onResolve plugin.

import { getAllMCPConfigs } from './mcpAuth.js';
import { createLogger } from '../../utils/logger.js';
import type { ConnectorInfo } from '../../types/mcp.js';

export type { ConnectorInfo };

const log = createLogger('MCP_CONN_LOCAL');

const notImplemented = (op: string): void => {
  log.warn(`MCP connector op "${op}" not implemented in local bundle yet (lands in C16–C19)`);
};

export const getAllConnectors = async (_userId: string): Promise<ConnectorInfo[]> => {
  // Surface the connector catalog so the UI can render the connect/disconnect
  // controls — but every connector reports as not-connected until C19.
  const configs = getAllMCPConfigs();
  return Object.values(configs).map((c) => ({
    id: c.id,
    name: c.name,
    connected: false,
    accountEmail: null,
    connectedAt: null,
  }));
};

export const getConnector = async (_userId: string, id: string): Promise<ConnectorInfo | null> => {
  const configs = getAllMCPConfigs();
  const c = configs[id];
  if (!c) return null;
  return { id: c.id, name: c.name, connected: false, accountEmail: null, connectedAt: null };
};

export const isConnectorConnected = async (_userId: string, _id: string): Promise<boolean> => false;

export const markConnectorConnected = async (
  _userId: string,
  _id: string,
  _accountEmail?: string | null,
): Promise<void> => {
  notImplemented('markConnectorConnected');
};

export const saveConnectorAuthData = async (
  _userId: string,
  _id: string,
  _data: Record<string, unknown>,
): Promise<void> => {
  notImplemented('saveConnectorAuthData');
};

export const getConnectorAuthData = async (
  _userId: string,
  _id: string,
): Promise<Record<string, unknown> | null> => {
  return null;
};

export const hasConnectorAuthData = async (_userId: string, _id: string): Promise<boolean> => false;

export const disconnectConnector = async (_userId: string, _id: string): Promise<boolean> => {
  notImplemented('disconnectConnector');
  return false;
};

export const isConnectorConnectedGlobal = async (_id: string): Promise<boolean> => false;
