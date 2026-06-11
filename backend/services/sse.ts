// services/sse.ts
import type { ServerResponse } from 'http';
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SSE');

const DEFAULT_SSE_HEARTBEAT_INTERVAL_MS = 15000;

// ── Event Buffer Config ──
// Keep events for 2 minutes max, or 1000 entries — whichever is hit first.
// Matches the frontend's retry window so reconnecting clients can always catch up.
const EVENT_BUFFER_MAX_AGE_MS = 120_000; // 2 minutes
const EVENT_BUFFER_MAX_SIZE = 1000;
const BUFFER_PRUNE_INTERVAL_MS = 15_000; // Prune every 15s (piggybacks on heartbeat)

// ── Helpers ──

const hasConnectedSseClients = (): boolean => globalState.sseClients.size > 0;

/**
 * Build an SSE payload with a monotonic `id:` field for reconnect replay.
 * The browser's EventSource exposes this as `MessageEvent.lastEventId`.
 */
const buildEventPayload = (eventType: string, eventData: unknown, seq: number): string => {
  return `id: ${seq}\nevent: ${eventType}\ndata: ${JSON.stringify(eventData)}\n\n`;
};

const broadcastPayload = (payload: string): void => {
  for (const client of globalState.sseClients) {
    try {
      client.write(payload);
    } catch {
      log.debug('Removing dead client');
      globalState.sseClients.delete(client);
    }
  }
};

/** Remove buffer entries older than max age or exceeding max size. */
const pruneEventBuffer = (): void => {
  const cutoff = Date.now() - EVENT_BUFFER_MAX_AGE_MS;
  const buf = globalState.eventBuffer;

  // Time-based prune
  let pruneIndex = 0;
  while (pruneIndex < buf.length && buf[pruneIndex].timestamp < cutoff) {
    pruneIndex++;
  }
  if (pruneIndex > 0) {
    globalState.eventBuffer = buf.slice(pruneIndex);
  }

  // Size-based prune
  if (globalState.eventBuffer.length > EVENT_BUFFER_MAX_SIZE) {
    globalState.eventBuffer = globalState.eventBuffer.slice(
      globalState.eventBuffer.length - EVENT_BUFFER_MAX_SIZE
    );
  }
};

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

// ── External forwarder hook ──
// The cloud device registers a forwarder so the FULL event stream of a
// desktop→cloud remote chat can be relayed back over the bridge (not just the
// final text). It runs on every sendSSE; the forwarder itself decides which
// events to forward (only those belonging to an active remote_chat session).
// Fire-and-forget: it must never throw or block the local broadcast.
type SseForwarder = (eventType: string, eventData: unknown) => void;
let sseForwarder: SseForwarder | null = null;
export const setSseForwarder = (fn: SseForwarder | null): void => {
  sseForwarder = fn;
};

// ── Public API ──

export const sendSSE = (eventType: string, eventData: unknown): void => {
  log.debug('Sending:', eventType, eventData);

  // Always buffer — even if no clients are connected right now.
  // This is the key: if the client disconnects mid-response, the agent keeps
  // emitting events and we capture them for replay when the client returns.
  const seq = ++globalState.eventSeq;
  globalState.eventBuffer.push({
    seq,
    eventType,
    eventData,
    timestamp: Date.now(),
  });

  // Mirror to the cloud→desktop forwarder BEFORE the local-clients early-return:
  // the headless cloud container usually has no SSE clients of its own, but it
  // still needs to relay these events back to the user's desktop.
  if (sseForwarder) {
    try { sseForwarder(eventType, eventData); } catch (err) { log.debug('sse forwarder error:', err); }
  }

  if (!hasConnectedSseClients()) {
    log.debug('No response stream available (buffered as seq %d)', seq);
    return;
  }

  broadcastPayload(buildEventPayload(eventType, eventData, seq));
};

export const sendError = (message: string): void => {
  sendSSE('error', { message });
};

export const sendSystem = (message: string): void => {
  sendSSE('system', { message });
};

/**
 * Replay all buffered events after the given sequence number to a single client.
 * Returns the number of events replayed, or -1 if the requested seq is too old
 * (already pruned from the buffer).
 */
export const replayEventsAfter = (lastSeq: number, client: ServerResponse): number => {
  const buf = globalState.eventBuffer;

  // If buffer is empty and client says seq 0, nothing to replay
  if (buf.length === 0) return 0;

  // Check if the requested seq is older than our oldest buffered event
  if (lastSeq > 0 && buf.length > 0 && lastSeq < buf[0].seq - 1) {
    log.warn(`Requested seq ${lastSeq} is too old (oldest buffered: ${buf[0].seq}). Client needs full refresh.`);
    return -1;
  }

  // Find the starting index — first event with seq > lastSeq
  let startIdx = 0;
  if (lastSeq > 0) {
    // Binary search for efficiency (buffer is sorted by seq)
    let lo = 0, hi = buf.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (buf[mid].seq <= lastSeq) lo = mid + 1;
      else hi = mid;
    }
    startIdx = lo;
  }

  if (startIdx >= buf.length) return 0;

  const count = buf.length - startIdx;
  log.info(`Replaying ${count} buffered events (seq ${buf[startIdx].seq}..${buf[buf.length - 1].seq}) to reconnecting client`);

  for (let i = startIdx; i < buf.length; i++) {
    const entry = buf[i];
    try {
      client.write(buildEventPayload(entry.eventType, entry.eventData, entry.seq));
    } catch {
      log.warn('Failed to write replay event to client');
      return i - startIdx; // Partial replay
    }
  }

  // Signal that replay is complete so the frontend knows live streaming begins
  try {
    const replayCompleteSeq = ++globalState.eventSeq;
    client.write(buildEventPayload('replay_complete', { replayedCount: count }, replayCompleteSeq));
  } catch {
    // Best-effort
  }

  return count;
};

/** Get the current sequence number (for initial connection — "you're starting from here"). */
export const getCurrentSeq = (): number => globalState.eventSeq;

export const startSSEHeartbeat = (intervalMs = DEFAULT_SSE_HEARTBEAT_INTERVAL_MS): void => {
  if (heartbeatTimer) return;

  heartbeatTimer = setInterval(() => {
    // Prune the event buffer on the heartbeat cycle (cheap, avoids a separate timer)
    pruneEventBuffer();

    if (!hasConnectedSseClients()) {
      return;
    }

    broadcastPayload(`:heartbeat ${Date.now()}\n\n`);
  }, intervalMs);
};

export const stopSSEHeartbeat = (): void => {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
};
