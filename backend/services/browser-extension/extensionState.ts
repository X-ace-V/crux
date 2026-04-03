// services/browser-extension/extensionState.ts

import type { ServerResponse } from 'http';
import type { SessionState } from '../../state.js';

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
}

export const extensionState: BrowserExtensionStateStore = {
  projects: new Map(),
  sessions: new Map(),
  usedPorts: new Set(),
};

// ── User-Scoped Access Helpers ──

export const getSessionForUser = (sessionId: string, username: string): ExtensionSession | undefined => {
  const session = extensionState.sessions.get(sessionId);
  if (!session || session.username !== username) return undefined;
  return session;
};

export const getProjectForUser = (projectId: string, username: string): ExtensionProject | undefined => {
  const project = extensionState.projects.get(projectId);
  if (!project || project.username !== username) return undefined;
  return project;
};

export const getUserSessions = (username: string): ExtensionSession[] =>
  Array.from(extensionState.sessions.values()).filter(session => session.username === username);

export const getUserProjects = (username: string): ExtensionProject[] =>
  Array.from(extensionState.projects.values()).filter(project => project.username === username);

export type AgentProject = ExtensionProject;
export type AgentMessage = ExtensionMessage;
export type AgentSession = ExtensionSession;
export const agentState = extensionState;
