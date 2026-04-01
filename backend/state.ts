// state.ts
import type { ServerResponse } from 'http';
import type { ChildProcess } from 'child_process';
import type { Session } from '@opencode-ai/sdk';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { ChannelSessionBinding } from './channels/types.js';
import type { TokenBreakdown } from './utils/tokenEstimator.js';

// Infer client type from SDK
export type OpencodeClient = ReturnType<typeof createOpencodeClient>;

// ============================================
// Part Types (for streaming history)
// ============================================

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

// ============================================
// Per-Message State
// ============================================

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

// ============================================
// Per-Session State (replaces single global State)
// ============================================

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
  // Per-session message state
  messageStates: Map<string, MessageState>;
  pendingMessageIds: Set<string>;
  sdkToDbMessageId: Map<string, string>;
  // Per-session message tracking (moved from messageHandlers module scope)
  messageRoles: Map<string, string>;
  currentAssistantMessageId: string | null;
  mappingAttempted: Set<string>;
  // Per-session pending diffs (moved from sessionHandlers module scope)
  pendingDiffs: Array<{ path: string; diffString: string | undefined; timestamp: number }>;
  // Currently active agent (swarm tracking)
  activeAgent: string;
  // Event listener abort controller
  eventAbortController: AbortController | null;
  // Token breakdown for the last prompt (filled before sending, enriched on completion)
  lastTokenBreakdown: TokenBreakdown | null;
}

// ============================================
// Global State (shared across sessions)
// ============================================

export interface GlobalState {
  sseClients: Set<ServerResponse>;
  sessions: Map<string, SessionState>;
  usedPorts: Set<number>;
  activeSessionId: string | null;
  channelSessions: Map<string, ChannelSessionBinding>;
}

/**
 * Create a new empty SessionState
 */
export const createSessionState = (
  sessionId: string,
  port: number,
  sandboxMode: boolean = true,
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
  isSandboxMode: sandboxMode,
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
  activeAgent: 'build',
  eventAbortController: null,
  lastTokenBreakdown: null,
});

// Global state singleton
export const globalState: GlobalState = {
  sseClients: new Set(),
  sessions: new Map(),
  usedPorts: new Set(),
  activeSessionId: null,
  channelSessions: new Map(),
};

// ============================================
// Legacy compatibility — `state` export
// This is a facade that delegates to the active session.
// Kept so that files not yet refactored can still import `state`.
// Will be removed once all consumers are migrated.
// ============================================

export interface State {
  client: OpencodeClient | null;
  session: Session | null;
  serverProcess: ChildProcess | null;
  sseClients: Set<ServerResponse>;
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

export const state: State = new Proxy({} as State, {
  get(_target, prop: string) {
    const active = getActiveSession();
    switch (prop) {
      case 'client': return active?.client ?? null;
      case 'session': return active?.opencodeSession ?? null;
      case 'serverProcess': return active?.serverProcess ?? null;
      case 'sseResponse': return globalState.sseClients;
      case 'currentSessionId': return globalState.activeSessionId;
      case 'messageStates': return active?.messageStates ?? new Map();
      case 'pendingMessageIds': return active?.pendingMessageIds ?? new Set();
      case 'sdkToDbMessageId': return active?.sdkToDbMessageId ?? new Map();
      case 'isSandboxMode': return active?.isSandboxMode ?? true;
      case 'currentFolderPath': return active?.folderPath ?? null;
      case 'activeMcpId': return active?.activeMcpId ?? null;
      case 'currentModel': return active?.currentModel ?? '';
      case 'currentProvider': return active?.currentProvider ?? '';
      default: return undefined;
    }
  },
  set(_target, prop: string, value) {
    const active = getActiveSession();
    switch (prop) {
      case 'client': if (active) active.client = value; break;
      case 'session': if (active) active.opencodeSession = value; break;
      case 'serverProcess': if (active) active.serverProcess = value; break;
      case 'sseResponse': break; // No-op — use globalState.sseClients directly
      case 'currentSessionId': globalState.activeSessionId = value; break;
      case 'isSandboxMode': if (active) active.isSandboxMode = value; break;
      case 'currentFolderPath': if (active) active.folderPath = value; break;
      case 'activeMcpId': if (active) active.activeMcpId = value; break;
      case 'currentModel': if (active) active.currentModel = value; break;
      case 'currentProvider': if (active) active.currentProvider = value; break;
      default: break;
    }
    return true;
  },
});
