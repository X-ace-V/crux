// services/browser-extension/extensionState.ts

import type { ExtensionProject, ExtensionMessage, ExtensionSession } from '../../types/extension.js';

export type { ExtensionProject, ExtensionMessage, ExtensionSession };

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
