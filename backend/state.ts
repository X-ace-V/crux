// state.ts
import type { ServerResponse } from 'http';
import type { ChildProcess } from 'child_process';
import type { Session } from '@opencode-ai/sdk';
import { createOpencodeClient } from '@opencode-ai/sdk';

// Infer client type from SDK
export type OpencodeClient = ReturnType<typeof createOpencodeClient>;

// Accumulated tool call during streaming
export interface AccumulatedToolCall {
  id: string;
  tool: string;
  status: string;
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  timestamp: number;
}

// Accumulated file diff during streaming
export interface AccumulatedFileDiff {
  id: string;
  path: string;
  operation: 'created' | 'modified' | 'deleted';
  summary: { added: number; removed: number };
  hunks: any[];
  raw?: string;
  timestamp: number;
}

// Accumulators for current message being streamed
export interface MessageAccumulator {
  toolCalls: AccumulatedToolCall[];
  reasoning: string;
  fileDiffs: AccumulatedFileDiff[];
}

export interface State {
  client: OpencodeClient | null;
  session: Session | null;
  sseResponse: ServerResponse | null;
  serverProcess: ChildProcess | null;
  messageParts: Map<string, string>;
  currentSessionId: string | null;
  messageAccumulator: MessageAccumulator;
}

// Initial empty accumulator
const createEmptyAccumulator = (): MessageAccumulator => ({
  toolCalls: [],
  reasoning: '',
  fileDiffs: [],
});

export const state: State = {
  client: null,
  session: null,
  sseResponse: null,
  serverProcess: null,
  messageParts: new Map(),
  currentSessionId: null,
  messageAccumulator: createEmptyAccumulator(),
};

export const resetState = (): void => {
  state.client = null;
  state.session = null;
  state.messageParts.clear();
  state.currentSessionId = null;
  state.messageAccumulator = createEmptyAccumulator();
};

export const resetMessageAccumulator = (): void => {
  state.messageAccumulator = createEmptyAccumulator();
  state.messageParts.clear();
};