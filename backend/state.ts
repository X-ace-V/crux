// state.ts
import type { ServerResponse } from 'http';
import type { ChildProcess } from 'child_process';
import type { Session } from '@opencode-ai/sdk';
import { createOpencodeClient } from '@opencode-ai/sdk';

// Infer client type from SDK
export type OpencodeClient = ReturnType<typeof createOpencodeClient>;

export interface State {
  client: OpencodeClient | null;
  session: Session | null;
  sseResponse: ServerResponse | null;
  serverProcess: ChildProcess | null;
  messageParts: Map<string, string>;
  currentSessionId: string | null;
}

export const state: State = {
  client: null,
  session: null,
  sseResponse: null,
  serverProcess: null,
  messageParts: new Map(),
  currentSessionId: null, 
};

export const resetState = (): void => {
  state.client = null;
  state.session = null;
  state.messageParts.clear();
  state.currentSessionId = null;
};