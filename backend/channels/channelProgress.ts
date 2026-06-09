// channels/channelProgress.ts
// Streams partial text and progress updates to channel users during AI processing.
// Uses a single editable status message + a single editable stream message.

import { globalState, type SessionState } from '../state.js';
import type { ChannelAdapter, ChannelType } from '../types/channel.js';
import { LOCAL_OWNER } from './channelRouter.js';

// Platform connectors (WhatsApp, Telegram, Discord) — shared ref set by channelRouter at boot.
// Keys are `${ownerCruxUserId}:${channelType}` (see channelRouter.ts adapterKey).
let adapters: Map<string, ChannelAdapter>;
export const setAdaptersRef = (ref: Map<string, ChannelAdapter>): void => {
  adapters = ref;
};

interface StreamState {
  typingInterval: ReturnType<typeof setInterval> | null;
  statusMessageId: string | null;
  statusCreatePromise: Promise<string | null> | null;
  lastStatusText: string;
  lastStatusAt: number;
  streamMessageId: string | null;
  streamCreatePromise: Promise<string | null> | null;
  lastStreamedText: string;
  lastStreamAt: number;
}

// One StreamState per active session — tracks typing, status, and text streaming message IDs
const activeStreams = new Map<string, StreamState>();

// ── Timing ──
const TEXT_STREAM_INTERVAL_MS = 1500;
const STATUS_DEBOUNCE_MS = 2000;
const TYPING_REFRESH_INTERVAL_MS = 4000;

// ── Stream Limits ──
export const STREAM_MESSAGE_MAX_LENGTH = 1900;
const MIN_TEXT_GROWTH = 20;
const INITIAL_STREAM_THRESHOLD = 200;
const TRUNCATION_SUFFIX_LENGTH = 4;
const AGENT_DESCRIPTION_MAX_LENGTH = 80;

const getOrCreateStream = (sessionId: string): StreamState => {
  let streamState = activeStreams.get(sessionId);
  if (!streamState) {
    streamState = {
      typingInterval: null,
      statusMessageId: null,
      statusCreatePromise: null,
      lastStatusText: '',
      lastStatusAt: 0,
      streamMessageId: null,
      streamCreatePromise: null,
      lastStreamedText: '',
      lastStreamAt: 0,
    };
    activeStreams.set(sessionId, streamState);
  }
  return streamState;
};

const getChannel = (sessionId: string) => {
  const binding = globalState.channelSessions.get(sessionId);
  if (!binding || !adapters) return null;
  const ownerKey = `${binding.ownerCruxUserId}:${binding.channelType}`;
  const localKey = `${LOCAL_OWNER}:${binding.channelType}`;
  const adapter = adapters.get(ownerKey) ?? adapters.get(localKey);
  if (!adapter) return null;
  return { adapter, userId: binding.channelUserId };
};

const refreshTyping = (sessionId: string): void => {
  const channel = getChannel(sessionId);
  if (channel) channel.adapter.sendTypingIndicator(channel.userId).catch(() => {});
};

export const startTypingLoop = (sessionId: string): void => {
  const streamState = getOrCreateStream(sessionId);
  if (streamState.typingInterval) return;
  refreshTyping(sessionId);
  streamState.typingInterval = setInterval(() => refreshTyping(sessionId), TYPING_REFRESH_INTERVAL_MS);
};

export const stopTypingLoop = (sessionId: string): void => {
  const streamState = activeStreams.get(sessionId);
  if (streamState?.typingInterval) {
    clearInterval(streamState.typingInterval);
    streamState.typingInterval = null;
  }
};

const sendOrEditStatus = (sessionId: string, text: string): void => {
  const streamState = getOrCreateStream(sessionId);
  const now = Date.now();
  const isDuplicate = text === streamState.lastStatusText && now - streamState.lastStatusAt < STATUS_DEBOUNCE_MS;
  if (isDuplicate) return;

  const channel = getChannel(sessionId);
  if (!channel) return;

  // Email is not a live chat — it can't edit or track a status message, so a
  // "Thinking…/Running…" ping would go out as its own separate email. Suppress
  // all status for email; only the final response is delivered (onSessionIdle).
  if (channel.adapter.channelType === 'email') return;

  streamState.lastStatusText = text;
  streamState.lastStatusAt = now;

  if (streamState.statusMessageId && channel.adapter.editMessage) {
    channel.adapter.editMessage(channel.userId, streamState.statusMessageId, text).catch(() => {});
  } else if (!streamState.statusCreatePromise && channel.adapter.sendAndTrackMessage) {
    const promise = channel.adapter.sendAndTrackMessage(channel.userId, text)
      .then(msgId => { if (msgId) streamState.statusMessageId = msgId; return msgId; })
      .catch(() => null)
      .finally(() => { if (streamState.statusCreatePromise === promise) streamState.statusCreatePromise = null; });
    streamState.statusCreatePromise = promise;
  } else {
    channel.adapter.sendTextMessage(channel.userId, text).catch(() => {});
  }
};

// Once text streaming begins, the status message (thinking/tool indicators) is obsolete
const clearStatusMessage = (sessionId: string): void => {
  const streamState = activeStreams.get(sessionId);
  if (streamState) {
    streamState.statusMessageId = null;
    streamState.statusCreatePromise = null;
  }
};

// Edits a single message in-place — avoids flooding the chat with partial updates
export const onChannelTextStream = (sessionState: SessionState, fullText: string): void => {
  const sessionId = sessionState.sessionId;
  if (!globalState.channelSessions.has(sessionId)) return;

  const streamStatus = getOrCreateStream(sessionId);
  const now = Date.now();

  const tooSoon = now - streamStatus.lastStreamAt < TEXT_STREAM_INTERVAL_MS;
  const tooSmall = fullText.length < streamStatus.lastStreamedText.length + MIN_TEXT_GROWTH
    && fullText.length < INITIAL_STREAM_THRESHOLD;
  if (tooSoon || tooSmall) return;

  streamStatus.lastStreamAt = now;

  const channel = getChannel(sessionId);
  if (!channel) return;
  if (!channel.adapter.sendAndTrackMessage || !channel.adapter.editMessage) return;

  const displayText = fullText.length > STREAM_MESSAGE_MAX_LENGTH - TRUNCATION_SUFFIX_LENGTH
    ? fullText.substring(0, STREAM_MESSAGE_MAX_LENGTH - TRUNCATION_SUFFIX_LENGTH) + '...'
    : fullText + ' ▍';

  streamStatus.lastStreamedText = fullText;

  if (streamStatus.streamMessageId) {
    channel.adapter.editMessage(channel.userId, streamStatus.streamMessageId, displayText).catch(() => {});
    return;
  }

  if (streamStatus.streamCreatePromise) return;

  const createPromise = channel.adapter.sendAndTrackMessage(channel.userId, displayText)
    .then((msgId) => {
      if (msgId) streamStatus.streamMessageId = msgId;
      return msgId;
    })
    .catch(() => null)
    .finally(() => {
      if (streamStatus.streamCreatePromise === createPromise) streamStatus.streamCreatePromise = null;
    });

  streamStatus.streamCreatePromise = createPromise;
};

export const finalizeStream = async (sessionId: string, finalText: string): Promise<boolean> => {
  const streamState = activeStreams.get(sessionId);
  if (!streamState) return false;

  if (streamState.streamCreatePromise) {
    await streamState.streamCreatePromise.catch(() => null);
  }
  if (!streamState.streamMessageId) return false;

  const channel = getChannel(sessionId);
  if (!channel?.adapter.editMessage) return false;

  const displayText = finalText.length > STREAM_MESSAGE_MAX_LENGTH
    ? finalText.substring(0, STREAM_MESSAGE_MAX_LENGTH - 3) + '...'
    : finalText;
  await channel.adapter.editMessage(channel.userId, streamState.streamMessageId, displayText).catch(() => {});
  return true;
};

export const cleanupSession = (sessionId: string): void => {
  stopTypingLoop(sessionId);
  activeStreams.delete(sessionId);
};

// ── Event handlers (called from messageHandlers.ts) ──

export const onChannelReasoning = (sessionState: SessionState, _reasoningText: string): void => {
  const sessionId = sessionState.sessionId;
  if (!globalState.channelSessions.has(sessionId)) return;
  startTypingLoop(sessionId);
  sendOrEditStatus(sessionId, '_Thinking..._');
};

export const onChannelTextStarted = (sessionState: SessionState): void => {
  const sessionId = sessionState.sessionId;
  if (!globalState.channelSessions.has(sessionId)) return;
  startTypingLoop(sessionId);
  clearStatusMessage(sessionId);
};

export const onChannelToolUpdate = (sessionState: SessionState, toolName: string, status: string, title?: string): void => {
  const sessionId = sessionState.sessionId;
  if (!globalState.channelSessions.has(sessionId)) return;
  startTypingLoop(sessionId);

  const displayName = title || toolName.replace(/_/g, ' ');
  if (status === 'running' || status === 'pending') {
    sendOrEditStatus(sessionId, `_Running: ${displayName}..._`);
  }
};

export const onChannelAgentSwitch = (sessionState: SessionState, agentName: string, description?: string): void => {
  const sessionId = sessionState.sessionId;
  if (!globalState.channelSessions.has(sessionId)) return;

  const truncatedDesc = description ? `: ${description.substring(0, AGENT_DESCRIPTION_MAX_LENGTH)}` : '';
  sendOrEditStatus(sessionId, `_Delegating to ${agentName}${truncatedDesc}_`);
};
