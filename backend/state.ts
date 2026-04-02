// state.ts
import type { ServerResponse } from 'http';
import type { ChildProcess } from 'child_process';
import type { Session } from '@opencode-ai/sdk';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { ChannelSessionBinding } from './channels/types.js';
import type { TokenBreakdown } from './utils/tokenEstimator.js';

// Infer client type from SDK
export type OpencodeClient = ReturnType<typeof createOpencodeClient>;

// ── Defaults ──
const DEFAULT_ACTIVE_AGENT = 'build';

// ── Part Types ──

export interface ReasoningPart {
  id: string;
  type: 'reasoning';
  text: string;
  timestamp: number;
  order: number;
}

export interface TextPart {
  id: string;
  type: 'text';
  text: string;
  timestamp: number;
  order: number;
}

export interface ToolCallPart {
  id: string;
  type: 'tool';
  tool: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  parsedData: Record<string, any>;
  timestamp: number;
  order: number;
}

export interface FileDiffPart {
  id: string;
  type: 'file_diff';
  path: string;
  operation: 'created' | 'modified' | 'deleted';
  summary: { added: number; removed: number };
  hunks: any[];
  raw?: string;
  timestamp: number;
  order: number;
}

export type MessagePart = ReasoningPart | TextPart | ToolCallPart | FileDiffPart;

// ── Message State ──

export interface MessageState {
  messageId: string;
  sessionId: string;
  parts: MessagePart[];
  textParts: Map<string, TextPart>;
  reasoningParts: Map<string, ReasoningPart>;
  toolCalls: Map<string, ToolCallPart>;
  fileDiffs: Map<string, FileDiffPart>;
  hasTextStarted: boolean;
  isComplete: boolean;
  agentName: string | null;
}

// ── Session State ──

export interface SessionState {
  sessionId: string;
  userId: string | null;
  username: string | null;
  client: OpencodeClient | null;
  opencodeSession: Session | null;
  serverProcess: ChildProcess | null;
  port: number;
  isSandboxMode: boolean;
  folderPath: string | null;
  sandboxPath: string | null;
  activeMcpId: string | null;
  connectedMcpIds: Set<string>;
  currentModel: string;
  currentProvider: string;
  currentImageModel: string;
  messageStates: Map<string, MessageState>;
  pendingMessageIds: Set<string>;
  sdkToDbMessageId: Map<string, string>;
  messageRoles: Map<string, string>;
  currentAssistantMessageId: string | null;
  mappingAttempted: Set<string>;
  pendingDiffs: Array<{ path: string; diffString: string | undefined; timestamp: number }>;
  activeAgent: string;
  eventAbortController: AbortController | null;
  lastTokenBreakdown: TokenBreakdown | null;
  // True between cancelRoute calling abort() and session.idle arriving — suppresses the expected abort error
  wasCancelled: boolean;
  // Set after fetch failed so handleSessionIdle can cancel it if OpenCode recovers naturally
  fetchFailedWatchdog: ReturnType<typeof setTimeout> | null;
}

// ── Global State ──

export interface GlobalState {
  sseClients: Set<ServerResponse>;
  sessions: Map<string, SessionState>;
  usedPorts: Set<number>;
  activeSessionId: string | null;
  channelSessions: Map<string, ChannelSessionBinding>;
}

export const createSessionState = (
  sessionId: string,
  port: number,
  isSandboxMode: boolean = true,
  folderPath: string | null = null,
  sandboxPath: string | null = null,
): SessionState => ({
  sessionId,
  userId: null,
  username: null,
  client: null,
  opencodeSession: null,
  serverProcess: null,
  port,
  isSandboxMode,
  folderPath,
  sandboxPath,
  activeMcpId: null,
  connectedMcpIds: new Set(),
  currentModel: '',
  currentProvider: '',
  currentImageModel: '',
  messageStates: new Map(),
  pendingMessageIds: new Set(),
  sdkToDbMessageId: new Map(),
  messageRoles: new Map(),
  currentAssistantMessageId: null,
  mappingAttempted: new Set(),
  pendingDiffs: [],
  activeAgent: DEFAULT_ACTIVE_AGENT,
  eventAbortController: null,
  lastTokenBreakdown: null,
  wasCancelled: false,
  fetchFailedWatchdog: null,
});

export const globalState: GlobalState = {
  sseClients: new Set(),
  sessions: new Map(),
  usedPorts: new Set(),
  activeSessionId: null,
  channelSessions: new Map(),
};

// ── Legacy State Facade ──

export interface State {
  client: OpencodeClient | null;
  session: Session | null;
  serverProcess: ChildProcess | null;
  sseClients: Set<ServerResponse>;
  sseResponse: Set<ServerResponse>;
  currentSessionId: string | null;
  messageStates: Map<string, MessageState>;
  pendingMessageIds: Set<string>;
  sdkToDbMessageId: Map<string, string>;
  isSandboxMode: boolean;
  currentFolderPath: string | null;
  activeMcpId: string | null;
  currentModel: string;
  currentProvider: string;
  currentImageModel: string;
}

const getActiveSession = (): SessionState | undefined => {
  if (!globalState.activeSessionId) return undefined;
  return globalState.sessions.get(globalState.activeSessionId);
};

const readLegacyStateProperty = (property: string, activeSession?: SessionState): unknown => {
  switch (property) {
    case 'client':
      return activeSession?.client ?? null;
    case 'session':
      return activeSession?.opencodeSession ?? null;
    case 'serverProcess':
      return activeSession?.serverProcess ?? null;
    case 'sseClients':
    case 'sseResponse':
      return globalState.sseClients;
    case 'currentSessionId':
      return globalState.activeSessionId;
    case 'messageStates':
      return activeSession?.messageStates ?? new Map();
    case 'pendingMessageIds':
      return activeSession?.pendingMessageIds ?? new Set();
    case 'sdkToDbMessageId':
      return activeSession?.sdkToDbMessageId ?? new Map();
    case 'isSandboxMode':
      return activeSession?.isSandboxMode ?? true;
    case 'currentFolderPath':
      return activeSession?.folderPath ?? null;
    case 'activeMcpId':
      return activeSession?.activeMcpId ?? null;
    case 'currentModel':
      return activeSession?.currentModel ?? '';
    case 'currentProvider':
      return activeSession?.currentProvider ?? '';
    case 'currentImageModel':
      return activeSession?.currentImageModel ?? '';
    default:
      return undefined;
  }
};

const writeLegacyStateProperty = (property: string, value: unknown, activeSession?: SessionState): void => {
  switch (property) {
    case 'client':
      if (activeSession) activeSession.client = value as OpencodeClient | null;
      return;
    case 'session':
      if (activeSession) activeSession.opencodeSession = value as Session | null;
      return;
    case 'serverProcess':
      if (activeSession) activeSession.serverProcess = value as ChildProcess | null;
      return;
    case 'sseClients':
    case 'sseResponse':
      return;
    case 'currentSessionId':
      globalState.activeSessionId = value as string | null;
      return;
    case 'isSandboxMode':
      if (activeSession) activeSession.isSandboxMode = value as boolean;
      return;
    case 'currentFolderPath':
      if (activeSession) activeSession.folderPath = value as string | null;
      return;
    case 'activeMcpId':
      if (activeSession) activeSession.activeMcpId = value as string | null;
      return;
    case 'currentModel':
      if (activeSession) activeSession.currentModel = value as string;
      return;
    case 'currentProvider':
      if (activeSession) activeSession.currentProvider = value as string;
      return;
    case 'currentImageModel':
      if (activeSession) activeSession.currentImageModel = value as string;
      return;
    default:
      return;
  }
};

export const state: State = new Proxy({} as State, {
  get(_target, property: string) {
    return readLegacyStateProperty(property, getActiveSession());
  },
  set(_target, property: string, value) {
    writeLegacyStateProperty(property, value, getActiveSession());
    return true;
  },
});
