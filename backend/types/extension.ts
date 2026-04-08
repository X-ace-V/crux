// types/extension.ts
// Shared type definitions for the browser extension session layer

import type { ServerResponse } from 'http';
import type { SessionState } from '../state.js';

export interface ExtensionProject {
  id: string;
  name: string;
  rootPath: string;
  preferredCli?: string;
  selectedModel?: string;
  useCcr?: boolean;
  enableChromeMcp?: boolean;
  username: string;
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
  userId: string | null;  // UUID — needed by analytics so events correlate with main app users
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

export type AgentProject = ExtensionProject;
export type AgentMessage = ExtensionMessage;
export type AgentSession = ExtensionSession;
