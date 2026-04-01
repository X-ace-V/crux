// services/browser-extension/extensionState.ts

import type { ServerResponse } from 'http';
import type { SessionState } from '../../state.js';
import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR } from '../../config.js';

export interface ExtensionProject {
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

export interface ExtensionMessage {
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

export interface ExtensionSession {
  id: string;
  projectId: string;
  name: string;
  title: string | null;
  engineName: string;
  provider: string;
  model: string;
  username: string;
  opencodeState: SessionState | null;
  messages: ExtensionMessage[];
  sseClients: Set<ServerResponse>;
  activeRequestId: string | null;
  currentAssistantMessageId: string | null;
  sdkToDbMessageId: Map<string, string>;
  streamBuffer: string;
  createdAt: string;
  updatedAt: string;
}

interface BrowserExtensionStateStore {
  projects: Map<string, ExtensionProject>;
  sessions: Map<string, ExtensionSession>;
  usedPorts: Set<number>;
  resolvedUsername: string | null;
}

export const extensionState: BrowserExtensionStateStore = {
  projects: new Map(),
  sessions: new Map(),
  usedPorts: new Set(),
  resolvedUsername: null,
};

export const resolveExtensionUsername = (): string | null => {
  if (extensionState.resolvedUsername) return extensionState.resolvedUsername;

  try {
    const userDirectories = fs.readdirSync(CRUX_DATA_DIR, { withFileTypes: true });
    for (const userDirectory of userDirectories) {
      if (!userDirectory.isDirectory()) continue;

      const modelsPath = path.join(CRUX_DATA_DIR, userDirectory.name, 'models.json');
      if (fs.existsSync(modelsPath)) {
        try {
          const providerConfig = JSON.parse(fs.readFileSync(modelsPath, 'utf-8'));
          const hasConfiguredProviderKey = Object.values(providerConfig).some((providerEntry: any) => providerEntry?.apiKey);

          if (hasConfiguredProviderKey) {
            extensionState.resolvedUsername = userDirectory.name;
            return userDirectory.name;
          }
        } catch {}
      }
    }
  } catch {}

  return null;
};

export type AgentProject = ExtensionProject;
export type AgentMessage = ExtensionMessage;
export type AgentSession = ExtensionSession;
export const agentState = extensionState;
export const resolveAgentUsername = resolveExtensionUsername;
