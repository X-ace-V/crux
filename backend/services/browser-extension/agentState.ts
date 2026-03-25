// services/browser-extension/agentState.ts
// In-memory state for the browser extension agent subsystem

import type { ServerResponse } from 'http';
import type { SessionState } from '../../state.js';
import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR } from '../../config.js';

export interface AgentProject {
  id: string;
  name: string;
  rootPath: string;
  preferredCli?: string;
  selectedModel?: string;
  useCcr?: boolean;
  enableChromeMcp?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  messageType?: string;
  requestId?: string;
  metadata?: any;
  isStreaming?: boolean;
  isFinal?: boolean;
  cliSource?: string;
  createdAt: string;
}

export interface AgentSession {
  id: string;
  projectId: string;
  name: string;
  title: string | null;     // AI-generated title (set after first message)
  engineName: string;       // "claude", "codex", "gemini", etc.
  provider: string;         // backend provider ID
  model: string;            // backend model ID
  username: string;         // authenticated user's slug (for DB persistence)
  // OpenCode state (reuses existing SessionState)
  opencodeState: SessionState | null;
  // In-memory message history
  messages: AgentMessage[];
  // Per-session SSE clients (extension EventSource connections)
  sseClients: Set<ServerResponse>;
  // Current request tracking
  activeRequestId: string | null;
  // Stable assistant message ID tracking (like main backend's currentAssistantMessageId)
  currentAssistantMessageId: string | null;
  // SDK message ID → DB message ID mapping (like main backend's sdkToDbMessageId)
  sdkToDbMessageId: Map<string, string>;
  // Accumulated text for streaming (reset per request)
  streamBuffer: string;
  createdAt: string;
  updatedAt: string;
}

interface AgentStateStore {
  projects: Map<string, AgentProject>;
  sessions: Map<string, AgentSession>;
  // Track ports allocated for agent OpenCode instances
  usedPorts: Set<number>;
  // Cached username for API key access (resolved on first request)
  resolvedUsername: string | null;
}

export const agentState: AgentStateStore = {
  projects: new Map(),
  sessions: new Map(),
  usedPorts: new Set(),
  resolvedUsername: null,
};

/**
 * Resolve a username that has API keys configured.
 * Scans the Crux data directory for user folders with models.json.
 * Caches the result so it's only resolved once.
 */
export const resolveAgentUsername = (): string | null => {
  if (agentState.resolvedUsername) return agentState.resolvedUsername;

  try {
    const entries = fs.readdirSync(CRUX_DATA_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const modelsPath = path.join(CRUX_DATA_DIR, entry.name, 'models.json');
      if (fs.existsSync(modelsPath)) {
        try {
          const data = JSON.parse(fs.readFileSync(modelsPath, 'utf-8'));
          // Check if at least one provider has an API key
          const hasKeys = Object.values(data).some((v: any) => v?.apiKey);
          if (hasKeys) {
            agentState.resolvedUsername = entry.name;
            return entry.name;
          }
        } catch {}
      }
    }
  } catch {}

  return null;
};
