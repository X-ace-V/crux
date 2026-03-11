// services/connectors.ts

import { CONNECTORS_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';

// --- Types ---

export interface ConnectorInfo {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string;
  accountEmail?: string;
  // Inline credential storage (e.g. Google Workspace OAuth keys + tokens)
  authData?: {
    oauthKeys?: Record<string, unknown>;
    credentials?: Record<string, unknown>;
  };
}

export interface ConnectorsData {
  connectors: Record<string, ConnectorInfo>;
}

// --- Default State ---

const DEFAULT_CONNECTORS: ConnectorsData = {
  connectors: {
    github: {
      id: 'github',
      name: 'GitHub',
      connected: false,
    },
    notion: {
      id: 'notion',
      name: 'Notion',
      connected: false,
    },
    context7: {
      id: 'context7',
      name: 'Context7',
      connected: false,
    },
    canva: {
      id: 'canva',
      name: 'Canva',
      connected: false,
    },
    gmail: {
      id: 'gmail',
      name: 'Google Workspace',
      connected: false,
    },
    excalidraw: {
      id: 'excalidraw',
      name: 'Excalidraw',
      connected: false,
    },
    stitch: {
      id: 'stitch',
      name: 'Stitch',
      connected: false,
    },
    'chrome-browser': {
      id: 'chrome-browser',
      name: 'Chrome Browser',
      connected: false,
    },
    remotion: {
      id: 'remotion',
      name: 'Remotion Video',
      connected: false,
    },
    framer: {
      id: 'framer',
      name: 'Framer',
      connected: false,
    },
    'deep-research': {
      id: 'deep-research',
      name: 'Deep Research',
      connected: false,
    },
  },
};

// --- Storage Functions ---

const loadConnectors = (): ConnectorsData => {
  const parsed = safeReadJSON<ConnectorsData>(CONNECTORS_PATH, DEFAULT_CONNECTORS);

  // Ensure connectors object exists
  if (!parsed.connectors) {
    return DEFAULT_CONNECTORS;
  }

  // Merge any new connectors from defaults that don't exist in saved file
  let updated = false;
  for (const [id, connector] of Object.entries(DEFAULT_CONNECTORS.connectors)) {
    if (!parsed.connectors[id]) {
      parsed.connectors[id] = connector;
      updated = true;
      console.log(`[Connectors] Added new connector: ${id}`);
    }
  }
  if (updated) {
    saveConnectors(parsed);
  }

  return parsed;
};

const saveConnectors = (data: ConnectorsData): void => {
  safeWriteJSON(CONNECTORS_PATH, data);
};

// --- Public API ---

/**
 * Get all connectors
 */
export const getAllConnectors = (): ConnectorInfo[] => {
  const data = loadConnectors();
  return Object.values(data.connectors);
};

/**
 * Get a single connector's status
 */
export const getConnector = (id: string): ConnectorInfo | null => {
  const data = loadConnectors();
  return data.connectors[id] || null;
};

/**
 * Check if a connector is connected
 */
export const isConnectorConnected = (id: string): boolean => {
  const connector = getConnector(id);
  return connector?.connected ?? false;
};

/**
 * Mark a connector as connected (after MCP OAuth via OpenCode)
 */
export const markConnectorConnected = (
  id: string,
  accountInfo?: string
): void => {
  const data = loadConnectors();

  if (!data.connectors[id]) {
    data.connectors[id] = {
      id,
      name: id.charAt(0).toUpperCase() + id.slice(1),
      connected: false,
    };
  }

  data.connectors[id] = {
    ...data.connectors[id],
    connected: true,
    connectedAt: new Date().toISOString(),
    accountEmail: accountInfo,
  };

  saveConnectors(data);
  console.log(`[Connectors] ${id} marked as connected`);
};

/**
 * Save auth data (credentials) for a connector inline in connectors.json
 */
export const saveConnectorAuthData = (
  id: string,
  authData: { oauthKeys?: Record<string, unknown>; credentials?: Record<string, unknown> }
): void => {
  const data = loadConnectors();

  if (!data.connectors[id]) {
    data.connectors[id] = {
      id,
      name: id.charAt(0).toUpperCase() + id.slice(1),
      connected: false,
    };
  }

  data.connectors[id].authData = {
    ...data.connectors[id].authData,
    ...authData,
  };

  saveConnectors(data);
  console.log(`[Connectors] Saved auth data for ${id}`);
};

/**
 * Get auth data for a connector
 */
export const getConnectorAuthData = (
  id: string
): { oauthKeys?: Record<string, unknown>; credentials?: Record<string, unknown> } | undefined => {
  const connector = getConnector(id);
  return connector?.authData;
};

/**
 * Check if a connector has auth data stored
 */
export const hasConnectorAuthData = (id: string): boolean => {
  const authData = getConnectorAuthData(id);
  return !!(authData?.oauthKeys && authData?.credentials);
};

/**
 * Disconnect a connector
 */
export const disconnectConnector = (id: string): boolean => {
  const data = loadConnectors();

  if (!data.connectors[id]) {
    return false;
  }

  data.connectors[id] = {
    ...data.connectors[id],
    connected: false,
    connectedAt: undefined,
    accountEmail: undefined,
    authData: undefined,
  };

  saveConnectors(data);
  console.log(`[Connectors] ${id} disconnected`);
  return true;
};
