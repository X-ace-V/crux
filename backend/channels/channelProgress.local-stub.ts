// channels/channelProgress.local-stub.ts
// Local-bundle replacement for channelProgress.ts. Channel progress callbacks
// (typing indicators, streaming text relay, tool-update relays) are hosted-only;
// on local they're no-ops. The actual local-side handling for Phase 6 channel
// fan-out (C35) goes through a different SSE flow.
//
// Swapped in at build time by esbuild.local.cjs's onResolve plugin.

import type { SessionState } from '../state.js';

export const setAdaptersRef = (_ref: Map<unknown, unknown>): void => { /* no-op */ };
export const STREAM_MESSAGE_MAX_LENGTH = 1900;
export const startTypingLoop = (_sessionId: string): void => { /* no-op */ };
export const stopTypingLoop = (_sessionId: string): void => { /* no-op */ };
export const onChannelTextStream = (_sessionState: SessionState, _fullText: string): void => { /* no-op */ };
export const finalizeStream = async (_sessionId: string, _finalText: string): Promise<boolean> => false;
export const cleanupSession = (_sessionId: string): void => { /* no-op */ };
export const onChannelReasoning = (_sessionState: SessionState, _reasoningText: string): void => { /* no-op */ };
export const onChannelTextStarted = (_sessionState: SessionState): void => { /* no-op */ };
export const onChannelToolUpdate = (
  _sessionState: SessionState,
  _toolName: string,
  _status: string,
  _title?: string,
): void => { /* no-op */ };
export const onChannelAgentSwitch = (
  _sessionState: SessionState,
  _agentName: string,
  _description?: string,
): void => { /* no-op */ };
