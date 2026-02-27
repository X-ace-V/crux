// state.ts
import type { ServerResponse } from 'http';
import type { ChildProcess } from 'child_process';
import type { Session } from '@opencode-ai/sdk';
import { createOpencodeClient } from '@opencode-ai/sdk';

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
}

// ============================================
// Global State
// ============================================

export interface State {
  client: OpencodeClient | null;
  session: Session | null;
  serverProcess: ChildProcess | null;
  sseResponse: ServerResponse | null;
  currentSessionId: string | null;
  messageStates: Map<string, MessageState>;
  pendingMessageIds: Set<string>;
  sdkToDbMessageId: Map<string, string>;
  // Sandbox mode tracking
  isSandboxMode: boolean;
  currentFolderPath: string | null;
  // Currently active MCP (tools loaded in agent context)
  activeMcpId: string | null;
  // Chrome process launched with CDP for browser-use MCP
  browserProcess: ChildProcess | null;
  // Current model/provider (for usage tracking)
  currentModel: string;
  currentProvider: string;
}

export const state: State = {
  client: null,
  session: null,
  serverProcess: null,
  sseResponse: null,
  currentSessionId: null,
  messageStates: new Map(),
  pendingMessageIds: new Set(),
  sdkToDbMessageId: new Map(),
  // Sandbox mode - true when no user folder is connected
  isSandboxMode: true,
  currentFolderPath: null,
  // No MCP tools loaded initially
  activeMcpId: null,
  // No browser process initially
  browserProcess: null,
  // Default model/provider
  currentModel: 'gemini-2.5-flash',
  currentProvider: 'google',
};