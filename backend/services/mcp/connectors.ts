// services/mcp/connectors.ts
// Per-user MCP connection state lives in the local (Electron-bundled) backend's
// SQLite DB (services/storage/database.ts mcp_connections table, wired via
// connectors.local-stub.ts at build time). Hosted never persists connector
// tokens — OAuth callbacks enqueue deliveries via oauthQueue.ts, the local
// backend drains them (C18/C19).
//
// Hosted still needs this module to compile — LOCAL-only routes that import
// from here (routes/oauth.ts, routes/mcp/connectorLifecycle.ts,
// routes/mcp/customConnectors.ts) exist in the shared codebase even though
// they're not registered on hosted. Every call below is a no-op stub on
// hosted; the esbuild-swapped local-stub.ts is where the real implementation
// lives.

import { createLogger } from '../../utils/logger.js';
import type { ConnectorInfo } from '../../types/mcp.js';

export type { ConnectorInfo };

// Preserved from the original Prisma-backed impl so call sites that destructure
// authData.credentials.accessToken / .apiKey / .mcpUrl still typecheck. The
// local-stub implementation returns the same shape.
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
};

const log = createLogger('MCP_CONN');

const notImplementedHosted = (op: string): void => {
  log.warn(`MCP connector op "${op}" called on hosted — should be local-only after C18-C20 refactor`);
};

export const getAllConnectors = async (_userId: string): Promise<ConnectorInfo[]> => {
  notImplementedHosted('getAllConnectors');
  return [];
};

export const getConnector = async (_userId: string, _id: string): Promise<ConnectorInfo | null> => {
  notImplementedHosted('getConnector');
  return null;
};

export const isConnectorConnected = async (_userId: string, _id: string): Promise<boolean> => {
  return false;
};

export const markConnectorConnected = async (
  _userId: string,
  _id: string,
  _accountInfo?: string | null,
): Promise<void> => {
  // hosted no-op; local-stub persists. OAuth flow calls this but hosted
  // routes that display connector state live on local.
};

export const saveConnectorAuthData = async (
  _userId: string,
  _id: string,
  _authData: StoredConnectorAuthData,
): Promise<void> => {
  // hosted no-op; the enqueueOAuthDelivery call in oauthFlows.ts hands the
  // freshly-issued token to the user's local backend for persistence.
};

export const getConnectorAuthData = async (
  _userId: string,
  _id: string,
): Promise<StoredConnectorAuthData | undefined> => {
  return undefined;
};

export const hasConnectorAuthData = async (_userId: string, _id: string): Promise<boolean> => {
  return false;
};

export const disconnectConnector = async (_userId: string, _id: string): Promise<boolean> => {
  notImplementedHosted('disconnectConnector');
  return false;
};

export const isConnectorConnectedGlobal = async (_id: string): Promise<boolean> => {
  return false;
};
