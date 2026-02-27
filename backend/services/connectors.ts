// services/connectors.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Storage location
const DATA_DIR = path.join(__dirname, '..', 'data');
const CONNECTORS_FILE = path.join(DATA_DIR, 'connectors.json');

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
    browseruse: {
      id: 'browseruse',
      name: 'Browser',
      connected: false,
    },
    gmail: { 
      id: 'gmail',        
      name: 'Google Workspace',          
      connected: false,
    },
  },
};

// --- Storage Functions ---

const ensureDataDir = (): void => {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
};

const loadConnectors = (): ConnectorsData => {
  ensureDataDir();

  if (!fs.existsSync(CONNECTORS_FILE)) {
    saveConnectors(DEFAULT_CONNECTORS);
    return DEFAULT_CONNECTORS;
  }

  try {
    const data = fs.readFileSync(CONNECTORS_FILE, 'utf-8');
    const parsed: ConnectorsData = JSON.parse(data);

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
  } catch (err) {
    console.error('[Connectors] Failed to load:', err);
    return DEFAULT_CONNECTORS;
  }
};

const saveConnectors = (data: ConnectorsData): void => {
  ensureDataDir();

  try {
    fs.writeFileSync(CONNECTORS_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('[Connectors] Failed to save:', err);
  }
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
