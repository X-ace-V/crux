// channels/channelProgress.ts
// Streams partial text and progress updates to channel users during AI processing.
// Uses a single editable status message + a single editable stream message.

import { globalState, type SessionState } from '../state.js';
import type { ChannelAdapter, ChannelType } from './types.js';

let adapters: Map<ChannelType, ChannelAdapter>;
export const setAdaptersRef = (ref: Map<ChannelType, ChannelAdapter>): void => {
  adapters = ref;
};

interface StreamState {
  typingInterval: ReturnType<typeof setInterval> | null;
  // Status message (thinking/tool updates) — edited in place
  statusMessageId: string | null;
  statusCreatePromise: Promise<string | null> | null;
  lastStatusText: string;
  lastStatusAt: number;
  // Text streaming — edited in place
  streamMessageId: string | null;
  streamCreatePromise: Promise<string | null> | null;
  lastStreamedText: string;
  lastStreamAt: number;
}

const streams = new Map<string, StreamState>();

const TEXT_STREAM_INTERVAL_MS = 1500;
const STATUS_DEBOUNCE_MS = 2000;
export const STREAM_MESSAGE_MAX_LENGTH = 1900;

const getStream = (sessionId: string): StreamState => {
  let s = streams.get(sessionId);
  if (!s) {
    s = {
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
    streams.set(sessionId, s);
  }
  return s;
};

const getChannel = (sessionId: string) => {
  const binding = globalState.channelSessions.get(sessionId);
  if (!binding || !adapters) return null;
  const adapter = adapters.get(binding.channelType as ChannelType);
  if (!adapter) return null;
  return { adapter, userId: binding.channelUserId };
};

const refreshTyping = (sessionId: string): void => {
  const ch = getChannel(sessionId);
  if (ch) ch.adapter.sendTypingIndicator(ch.userId).catch(() => {});
};

export const startTypingLoop = (sessionId: string): void => {
  const s = getStream(sessionId);
  if (s.typingInterval) return;
  refreshTyping(sessionId);
  s.typingInterval = setInterval(() => refreshTyping(sessionId), 4000);
};

export const stopTypingLoop = (sessionId: string): void => {
  const s = streams.get(sessionId);
  if (s?.typingInterval) {
    clearInterval(s.typingInterval);
    s.typingInterval = null;
  }
};

// Send or edit the status message (thinking, tool running, etc.)
const sendOrEditStatus = (sessionId: string, text: string): void => {
  const s = getStream(sessionId);
  const now = Date.now();
  if (text === s.lastStatusText && now - s.lastStatusAt < STATUS_DEBOUNCE_MS) return;

  const ch = getChannel(sessionId);
  if (!ch) return;

  s.lastStatusText = text;
  s.lastStatusAt = now;

  if (s.statusMessageId && ch.adapter.editMessage) {
    ch.adapter.editMessage(ch.userId, s.statusMessageId, text).catch(() => {});
  } else if (!s.statusCreatePromise && ch.adapter.sendAndTrackMessage) {
    const promise = ch.adapter.sendAndTrackMessage(ch.userId, text)
      .then(msgId => { if (msgId) s.statusMessageId = msgId; return msgId; })
      .catch(() => null)
      .finally(() => { if (s.statusCreatePromise === promise) s.statusCreatePromise = null; });
    s.statusCreatePromise = promise;
  } else {
    ch.adapter.sendTextMessage(ch.userId, text).catch(() => {});
  }
};

// Delete the status message (when text streaming starts, status is no longer needed)
const clearStatusMessage = (sessionId: string): void => {
  const s = streams.get(sessionId);
  if (s) {
    s.statusMessageId = null;
    s.statusCreatePromise = null;
  }
};

// Stream partial text by editing a single message
export const onChannelTextStream = (sessionState: SessionState, fullText: string): void => {
  const sessionId = sessionState.sessionId;
  if (!globalState.channelSessions.has(sessionId)) return;

  const s = getStream(sessionId);
  const now = Date.now();

  if (now - s.lastStreamAt < TEXT_STREAM_INTERVAL_MS) return;
  if (fullText.length < s.lastStreamedText.length + 20 && fullText.length < 200) return;

  s.lastStreamAt = now;

  const ch = getChannel(sessionId);
  if (!ch) return;
  if (!ch.adapter.sendAndTrackMessage || !ch.adapter.editMessage) return;

  const displayText = fullText.length > STREAM_MESSAGE_MAX_LENGTH - 4
    ? fullText.substring(0, STREAM_MESSAGE_MAX_LENGTH - 4) + '...'
    : fullText + ' ▍';

  s.lastStreamedText = fullText;

  if (s.streamMessageId) {
    ch.adapter.editMessage(ch.userId, s.streamMessageId, displayText).catch(() => {});
    return;
  }

  if (s.streamCreatePromise) return;

  const createPromise = ch.adapter.sendAndTrackMessage(ch.userId, displayText)
    .then((msgId) => {
      if (msgId) s.streamMessageId = msgId;
      return msgId;
    })
    .catch(() => null)
    .finally(() => {
      if (s.streamCreatePromise === createPromise) s.streamCreatePromise = null;
    });

  s.streamCreatePromise = createPromise;
};

export const finalizeStream = async (sessionId: string, finalText: string): Promise<boolean> => {
  const s = streams.get(sessionId);
  if (!s) return false;

  if (s.streamCreatePromise) {
    await s.streamCreatePromise.catch(() => null);
  }
  if (!s.streamMessageId) return false;

  const ch = getChannel(sessionId);
  if (!ch?.adapter.editMessage) return false;

  const displayText = finalText.length > STREAM_MESSAGE_MAX_LENGTH
    ? finalText.substring(0, STREAM_MESSAGE_MAX_LENGTH - 3) + '...'
    : finalText;
  await ch.adapter.editMessage(ch.userId, s.streamMessageId, displayText).catch(() => {});
  return true;
};

export const cleanupSession = (sessionId: string): void => {
  stopTypingLoop(sessionId);
  streams.delete(sessionId);
};

// --- Event handlers (called from messageHandlers.ts) ---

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

  const desc = description ? `: ${description.substring(0, 80)}` : '';
  sendOrEditStatus(sessionId, `_Delegating to ${agentName}${desc}_`);
};
