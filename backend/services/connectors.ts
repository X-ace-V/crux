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

export interface ConnectorTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // Unix timestamp
  scope?: string;
  tokenType?: string;
}

export interface ConnectorInfo {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string;
  accountEmail?: string;
  tokens?: ConnectorTokens;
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
    gmail: {
      id: 'gmail',
      name: 'Gmail',
      connected: false,
    },
    calendar: {
      id: 'calendar',
      name: 'Google Calendar',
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
    return JSON.parse(data);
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
 * Get all connectors (without sensitive tokens)
 */
export const getAllConnectors = (): Omit<ConnectorInfo, 'tokens'>[] => {
  const data = loadConnectors();

  return Object.values(data.connectors).map(({ tokens, ...rest }) => rest);
};

/**
 * Get a single connector's status
 */
export const getConnector = (id: string): ConnectorInfo | null => {
  const data = loadConnectors();
  return data.connectors[id] || null;
};

/**
 * Get connector tokens (for MCP config)
 */
export const getConnectorTokens = (id: string): ConnectorTokens | null => {
  const data = loadConnectors();
  const connector = data.connectors[id];

  if (!connector || !connector.connected || !connector.tokens) {
    return null;
  }

  return connector.tokens;
};

/**
 * Check if a connector is connected
 */
export const isConnectorConnected = (id: string): boolean => {
  const connector = getConnector(id);
  return connector?.connected ?? false;
};

/**
 * Save connector tokens after OAuth success
 */
export const saveConnectorTokens = (
  id: string,
  tokens: ConnectorTokens,
  accountEmail?: string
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
    accountEmail,
    tokens,
  };

  saveConnectors(data);
  console.log(`[Connectors] ${id} connected successfully`);
};

/**
 * Mark a connector as connected (for MCP-based auth where tokens are managed externally)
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
    // No tokens - managed by OpenCode MCP
  };

  saveConnectors(data);
  console.log(`[Connectors] ${id} marked as connected (MCP auth)`);
};

/**
 * Disconnect a connector (remove tokens)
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
    tokens: undefined,
  };

  saveConnectors(data);
  console.log(`[Connectors] ${id} disconnected`);
  return true;
};

/**
 * Check if tokens are expired and need refresh
 */
export const isTokenExpired = (id: string): boolean => {
  const tokens = getConnectorTokens(id);

  if (!tokens || !tokens.expiresAt) {
    return false;
  }

  // Consider expired if less than 5 minutes remaining
  const bufferMs = 5 * 60 * 1000;
  return Date.now() > (tokens.expiresAt - bufferMs);
};

/**
 * Update tokens (after refresh)
 */
export const updateConnectorTokens = (
  id: string,
  tokens: Partial<ConnectorTokens>
): void => {
  const data = loadConnectors();

  if (!data.connectors[id] || !data.connectors[id].tokens) {
    return;
  }

  data.connectors[id].tokens = {
    ...data.connectors[id].tokens!,
    ...tokens,
  };

  saveConnectors(data);
  console.log(`[Connectors] ${id} tokens updated`);
};