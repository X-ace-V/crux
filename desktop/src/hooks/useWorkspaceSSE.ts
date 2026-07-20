import { useState, useEffect, useRef, useCallback } from 'react';
import type {
  ToolEvent,
  FileDiff,
  ContextUsage,
  ChannelErrorPayload,
  ConnectorActivatedPayload,
  ConnectorDeactivatedPayload,
  BashApprovalPayload,
  BashApprovalResolvedPayload,
  SSEAgentStreamEvent,
  SSEAgentToolEvent,
  SSEFileChangeEvent,
  SSEContextUsageEvent,
  SSEAgentCompactionEvent,
  SSEErrorEvent,
  SSESessionUpdatedEvent,
  SSEAgentSwitchEvent,
  SSEAgentSubtaskEvent,
} from '../types/workspace';
import type { ThinkingStep } from '../types/chat';
import type { SessionStore } from './useSessionStore';
import { getApiBaseUrl } from '../api/axiosClient';
import { ensureLocalToken } from '../api/authApi';

// Built per-call (not at module top) so the live binding from initApiClient()
// is read after Electron tells us the backend port. With a const at module
// load we'd capture the bootstrap localhost:3000 and connect to the wrong
// host inside the packaged app.
const buildSseUrl = () => `${getApiBaseUrl()}/events`;

// SSE auth note: native EventSource cannot send custom headers, but the local
// backend (C13) authenticates via its cached bootstrap token — set by
// /api/internal/set-token after login, no header needed. So plain EventSource
// keeps working in the new architecture. If we ever hit a case where the
// bootstrap cache is stale (e.g., overlay window opens before main window
// pushed the token, or backend restart mid-session), migrate this file to
// @microsoft/fetch-event-source which DOES support headers.

// ── Reconnect Config ──
// Flat 15s between every attempt (10 tries × 15s = 2.5 min total). A short
// network blip doesn't warrant hammering the backend every second, and the
// debounced banner already hides latency from the user.
const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_INTERVAL_MS = 15_000;

// Only show the disconnect banner after this debounce — suppresses boot/HMR flicker.
// 1.5s is long enough to ignore HMR reconnects but short enough that real outages
// surface the "Reconnecting..." banner quickly.
const DISCONNECT_BANNER_DEBOUNCE_MS = 1500;

export type ReconnectState = 'idle' | 'connected' | 'reconnecting' | 'disconnected';

interface UseWorkspaceSSEOptions {
  enabled?: boolean;
  store: SessionStore;
}

interface UseWorkspaceSSEReturn {
  isConnected: boolean | null;
  reconnectState: ReconnectState;
  reconnectAttempt: number;
  maxReconnectAttempts: number;
  manualReconnect: () => void;
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  contextUsage: ContextUsage | null;
  /** Cumulative USD cost for the active session (see SessionLiveState.sessionCost). */
  sessionCost: number;
  thinkingSteps: ThinkingStep[];
  streamingText: string;
  currentMessageId: string | null;
  isAgentWorking: boolean;
  isThinkingComplete: boolean;
  error: string | null;
  sessionUpdates: SSESessionUpdatedEvent | null;
  /** Which session the current streaming data belongs to */
  streamingForSessionId: string | null;
  channelError: ChannelErrorPayload | null;
  /** Last connector the agent auto-activated for the current chat (one-shot). */
  connectorActivated: ConnectorActivatedPayload | null;
  clearConnectorActivated: () => void;
  /** Last connector the agent deactivated for the current chat (one-shot). */
  connectorDeactivated: ConnectorDeactivatedPayload | null;
  clearConnectorDeactivated: () => void;
  /** Bash command awaiting the user's Allow/Deny (No Access mode). Null when none. */
  bashApproval: BashApprovalPayload | null;
  clearBashApproval: () => void;
  clearChannelError: () => void;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;
  clearThinkingSteps: () => void;
  clearSessionUpdates: () => void;
  clearError: () => void;
  resetState: () => void;
  setToolEventsState: (events: ToolEvent[]) => void;
  setFileDiffsState: (diffs: FileDiff[]) => void;
  setContextUsageState: (usage: ContextUsage | null) => void;
  setSessionCostState: (cost: number) => void;
  setThinkingStepsState: (steps: ThinkingStep[]) => void;
  setStreamingText: React.Dispatch<React.SetStateAction<string>>;
  setCurrentMessageId: React.Dispatch<React.SetStateAction<string | null>>;
  setIsAgentWorking: React.Dispatch<React.SetStateAction<boolean>>;
  setIsThinkingComplete: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setStreamingForSessionId: React.Dispatch<React.SetStateAction<string | null>>;
}

export const useWorkspaceSSE = (options: UseWorkspaceSSEOptions): UseWorkspaceSSEReturn => {
  const { enabled = true, store } = options;

  const [isConnected, setIsConnected] = useState<boolean | null>(null);
  const [reconnectState, setReconnectState] = useState<ReconnectState>('idle');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  const hasConnectedOnce = useRef(false);
  const [toolEvents, setToolEvents] = useState<ToolEvent[]>([]);
  const [fileDiffs, setFileDiffs] = useState<FileDiff[]>([]);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  const [sessionCost, setSessionCost] = useState(0);
  const [thinkingSteps, setThinkingSteps] = useState<ThinkingStep[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [currentMessageId, setCurrentMessageId] = useState<string | null>(null);
  const [isAgentWorking, setIsAgentWorking] = useState(false);
  const [isThinkingComplete, setIsThinkingComplete] = useState(false);
  const [, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionUpdates, setSessionUpdates] = useState<SSESessionUpdatedEvent | null>(null);
  const [streamingForSessionId, setStreamingForSessionId] = useState<string | null>(null);
  const [channelError, setChannelError] = useState<ChannelErrorPayload | null>(null);
  const channelErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connectorActivated, setConnectorActivated] = useState<ConnectorActivatedPayload | null>(null);
  const [connectorDeactivated, setConnectorDeactivated] = useState<ConnectorDeactivatedPayload | null>(null);
  const [bashApproval, setBashApproval] = useState<BashApprovalPayload | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track the last received SSE sequence number for replay on reconnect
  const lastReceivedSeqRef = useRef<number>(0);
  const reconnectAttemptRef = useRef(0);
  // True while processing replayed events (suppresses redundant state resets)
  const isReplayingRef = useRef(false);

  // Ref-based cross-references to avoid stale closures between connect ↔ scheduleReconnect
  const connectRef = useRef<(isRetry?: boolean) => Promise<void>>(async () => {});
  const scheduleReconnectRef = useRef<() => void>(() => {});

  // Stable ref for the store so event listeners don't go stale
  const storeRef = useRef(store);
  useEffect(() => { storeRef.current = store; }, [store]);

  /** Extract and track the SSE sequence number from an event. */
  const trackSeq = (e: MessageEvent) => {
    if (e.lastEventId) {
      const seq = parseInt(e.lastEventId, 10);
      if (!isNaN(seq)) lastReceivedSeqRef.current = seq;
    }
  };

  /** Flat reconnect interval — see RECONNECT_INTERVAL_MS. */
  const getBackoffMs = (_attempt: number): number => RECONNECT_INTERVAL_MS;

  // --- SSE Connection ---

  const connect = useCallback(async (_isRetry = false) => {
    // Parked (signed out): every entry point funnels through here — mount,
    // retry timer, online listener, manualReconnect — so one guard stops the
    // whole loop from dialing with revoked credentials.
    if (!enabled) return;

    // Close any previous EventSource (covers StrictMode double-mount + reconnects)
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    // Skip the open if the browser knows the network is down. Our SSE target
    // is the local backend (localhost), which would otherwise reconnect
    // successfully and clear the "Reconnecting…" banner even while the user's
    // actual WAN is still gone — masking the offline state. handleOnline will
    // call us again when connectivity returns.
    //
    // We still tick scheduleReconnect so the counter advances 1/10 → 2/10 →
    // …; otherwise the cycle would die at whichever attempt was scheduled
    // before the early-out and the banner would freeze on a single number.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsConnected(false);
      setReconnectState('reconnecting');
      scheduleReconnectRef.current();
      return;
    }

    // Re-bridge the local JWT before opening the stream. The local backend
    // gates /events on its cached bootstrap token; if the token was never
    // pushed (race at boot, cache flushed, etc.) every reconnect would 401
    // forever. ensureLocalToken is idempotent, so calling it on every attempt
    // lets the retry loop actually self-heal. Awaited so the EventSource
    // open can't race ahead of the bootstrap token push.
    try {
      await ensureLocalToken();
    } catch (err) {
      console.warn('[SSE] ensureLocalToken failed pre-connect:', (err as Error)?.message || err);
    }

    const sseUrl = buildSseUrl();

    // Build URL with lastSeq for replay on reconnect
    const connectUrl = lastReceivedSeqRef.current > 0
      ? `${sseUrl}?lastSeq=${lastReceivedSeqRef.current}`
      : sseUrl;

    const eventSource = new EventSource(connectUrl, { withCredentials: true });
    eventSourceRef.current = eventSource;

    eventSource.onopen = () => {
      hasConnectedOnce.current = true;
      reconnectAttemptRef.current = 0;

      // Cancel any pending disconnect banner — reconnect succeeded in time
      if (disconnectBannerTimerRef.current) {
        clearTimeout(disconnectBannerTimerRef.current);
        disconnectBannerTimerRef.current = null;
      }

      setIsConnected(true);
      setReconnectState('connected');
      setReconnectAttempt(0);
      setError(null);
    };

    eventSource.onerror = (e) => {
      // Chromium dispatches server-sent `event: error\ndata: {...}` messages
      // (e.g. the backend's OPENCODE_CRASHED event when a user-initiated
      // session close kills OpenCode with exit code 1) as a MessageEvent of
      // type 'error'. That fires BOTH the named 'error' listener AND this
      // onerror handler. Treating it as a connection failure and forcing a
      // reconnect here is what made the banner flash on every tab close —
      // the connection was never actually broken, but connect()'s internal
      // eventSource.close() then truly broke it. Real connection errors have
      // no `.data` payload, so filter those through while handing server
      // events off to the named listener that knows how to parse them.
      if ((e as MessageEvent).data !== undefined) return;

      console.error('[SSE] Connection error');

      // DON'T reset isAgentWorking during reconnection — the agent is still
      // running on the backend. We'll get the latest state via event replay.
      // Only reset if reconnection fails completely (see scheduleReconnect).

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }

      if (enabled) {
        scheduleReconnectRef.current();
      }
    };

    // --- Event Listeners (ALL events route to the store, no filtering) ---

    eventSource.addEventListener('system', (e) => {
      trackSeq(e as MessageEvent);
    });

    eventSource.addEventListener('agent_stream', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEAgentStreamEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processStreamEvent(data.sessionId, data);
    });

    eventSource.addEventListener('agent_tool', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEAgentToolEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processToolEvent(data.sessionId, data);
    });

    eventSource.addEventListener('agent_reasoning', (e) => {
      trackSeq(e as MessageEvent);
      const data = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processReasoningEvent(data.sessionId, data);
    });

    eventSource.addEventListener('thinking_complete', (e) => {
      trackSeq(e as MessageEvent);
      const data = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processThinkingComplete(data.sessionId);
    });

    eventSource.addEventListener('agent_switch', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEAgentSwitchEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processAgentSwitch(data.sessionId, data.agentName, data.messageId);
    });

    eventSource.addEventListener('agent_subtask', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEAgentSubtaskEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processAgentSubtask(data.sessionId, data.agentName, data.description, data.messageId);
    });

    eventSource.addEventListener('file_change', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEFileChangeEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processFileChangeEvent(data.sessionId, data);
    });

    eventSource.addEventListener('context_usage', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEContextUsageEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processContextUsage(data.sessionId, data);
    });

    eventSource.addEventListener('agent_compaction', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSEAgentCompactionEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processCompaction(data.sessionId, data);
    });

    eventSource.addEventListener('message_complete', (e) => {
      trackSeq(e as MessageEvent);
      // Don't set isAgentWorking = false — wait for session_idle. Do fold this
      // turn's cost into the per-session running total (routed by sessionId so
      // it never mixes sessions); billed compaction turns arrive here too.
      try {
        const data = JSON.parse((e as MessageEvent).data);
        if (data?.sessionId) storeRef.current.processMessageComplete(data.sessionId, data);
      } catch { /* ignore malformed */ }
    });

    eventSource.addEventListener('session_idle', (e) => {
      trackSeq(e as MessageEvent);
      const data = JSON.parse(e.data);
      const eventSessionId = data.sessionId;
      if (eventSessionId) {
        storeRef.current.processIdleEvent(eventSessionId);
        // Always reset global flags — processIdleEvent may skip React sync
        // if the idle session isn't registered as active yet (race condition)
        setIsAgentWorking(false);
        setStreamingForSessionId(null);
        setIsLoading(false);
      }
    });

    eventSource.addEventListener('session_status', (e) => {
      trackSeq(e as MessageEvent);
    });

    eventSource.addEventListener('error', (e) => {
      trackSeq(e as MessageEvent);
      try {
        const data: SSEErrorEvent = JSON.parse((e as MessageEvent).data);
        // Prefer the error CODE for instant lookup of a curated message, EXCEPT for
        // codes whose static text hides a useful provider detail. For these we show
        // the provider's actual message instead:
        //   PROVIDER_ERROR / ACCESS_DENIED -> "model not supported", "need a Grok
        //     subscription ... upgrade at grok.com/supergrok", etc.
        //   RATE_LIMIT / QUOTA_EXCEEDED -> the curated text mentions an API-key
        //     "spending cap" which is wrong for subscriptions; the provider's own
        //     message (e.g. "you've hit your limit, try again in X") is accurate.
        // Guard against non-string payloads leaking "[object Object]".
        //   PAYMENT_REQUIRED -> opencode Zen/Go "No payment method. Add a payment
        //     method here: <billing url>" — the link is the whole point, show it.
        const PREFER_MESSAGE_CODES = ['PROVIDER_ERROR', 'ACCESS_DENIED', 'RATE_LIMIT', 'QUOTA_EXCEEDED', 'PAYMENT_REQUIRED'];
        const preferMessage =
          typeof data.code === 'string' && PREFER_MESSAGE_CODES.includes(data.code) &&
          typeof data.message === 'string' && !!data.message;
        const rawKey = preferMessage ? data.message : (data.code || data.message);
        const errorKey = typeof rawKey === 'string' ? rawKey : 'Unknown error';
        if (data.sessionId) {
          storeRef.current.processError(data.sessionId, errorKey);
        }
        setError(errorKey);
      } catch {
        // Native SSE error
      }
    });

    eventSource.addEventListener('todo_updated', (e) => {
      trackSeq(e as MessageEvent);
    });

    eventSource.addEventListener('file_edited', (e) => {
      trackSeq(e as MessageEvent);
    });

    // session_updated is GLOBAL — always process (for sidebar title updates)
    eventSource.addEventListener('session_updated', (e) => {
      trackSeq(e as MessageEvent);
      const data: SSESessionUpdatedEvent = JSON.parse(e.data);
      setSessionUpdates(data);
    });

    // Agent self-service: a connector the agent activated mid-turn via the
    // use_connector tool. Surfaced as a transient "Connected X" chip and used
    // to reflect the connector in the plus-menu selection.
    eventSource.addEventListener('connector_activated', (e) => {
      trackSeq(e as MessageEvent);
      try {
        const data: ConnectorActivatedPayload = JSON.parse(e.data);
        if (data && typeof data.id === 'string') {
          setConnectorActivated(data);
        }
      } catch {
        // Ignore malformed payloads.
      }
    });

    // Agent self-service: a connector the agent deactivated mid-turn via the
    // stop_connector tool. Mirrors connector_activated — used to drop the chip
    // from the plus-menu capsule so it reflects the connector is no longer live.
    eventSource.addEventListener('connector_deactivated', (e) => {
      trackSeq(e as MessageEvent);
      try {
        const data: ConnectorDeactivatedPayload = JSON.parse(e.data);
        if (data && typeof data.id === 'string') {
          setConnectorDeactivated(data);
        }
      } catch {
        // Ignore malformed payloads.
      }
    });

    // Bash approval gate (desktop/overlay, No Access mode): the agent wants to
    // run a command and is paused until the user answers. Latest request wins —
    // opencode asks one at a time, so a new one supersedes any stale prompt.
    eventSource.addEventListener('bash_approval', (e) => {
      trackSeq(e as MessageEvent);
      try {
        const data: BashApprovalPayload = JSON.parse(e.data);
        if (data && typeof data.approvalId === 'string') {
          setBashApproval(data);
        }
      } catch {
        // Ignore malformed payloads.
      }
    });

    // The pending prompt was resolved (answered here or in another window, mode
    // switched to full_access, or timed out) — clear it if it's the one showing.
    eventSource.addEventListener('bash_approval_resolved', (e) => {
      trackSeq(e as MessageEvent);
      try {
        const data: BashApprovalResolvedPayload = JSON.parse(e.data);
        setBashApproval((prev) => (prev && prev.approvalId === data.approvalId ? null : prev));
      } catch {
        // Ignore malformed payloads.
      }
    });

    eventSource.addEventListener('channel_error', (e) => {
      trackSeq(e as MessageEvent);
      const data: ChannelErrorPayload = JSON.parse(e.data);
      // Types say `message: string`, but SSE payloads are untrusted — a non-string
      // message would render as "[object Object]" once it reached the banner.
      if (typeof data.message !== 'string') {
        (data as { message: string }).message = 'Channel error';
      }
      console.warn('[SSE] Channel error:', data.channel, data.code, data.message);
      setChannelError(data);
      // Auto-clear after 5 seconds
      if (channelErrorTimerRef.current) clearTimeout(channelErrorTimerRef.current);
      channelErrorTimerRef.current = setTimeout(() => setChannelError(null), 5000);
    });

    // ── Replay signals from the backend ──

    eventSource.addEventListener('replay_complete', (e) => {
      trackSeq(e as MessageEvent);
      isReplayingRef.current = false;
    });

    eventSource.addEventListener('replay_stale', (e) => {
      trackSeq(e as MessageEvent);
      console.warn('[SSE] Event buffer expired. Full page refresh needed');
      // Buffer is too old; the client missed too many events.
      // Signal the user instead of silently losing data.
      setError('Connection was lost for too long. Please refresh the page.');
      isReplayingRef.current = false;
    });

  }, [enabled]);
  connectRef.current = connect;

  /** Schedule the next reconnect attempt with exponential backoff. */
  const scheduleReconnect = useCallback(() => {
    if (!enabled) return;

    const attempt = reconnectAttemptRef.current + 1;

    if (attempt > MAX_RECONNECT_ATTEMPTS) {
      // Exhausted all retries — enter disconnected state
      console.error(`[SSE] Reconnection failed after ${MAX_RECONNECT_ATTEMPTS} attempts`);
      setReconnectState('disconnected');
      setReconnectAttempt(attempt - 1);
      setIsConnected(false);

      // NOW reset agent state — the connection is truly lost
      setIsAgentWorking(false);
      setStreamingForSessionId(null);
      return;
    }

    reconnectAttemptRef.current = attempt;
    const delay = getBackoffMs(attempt);

    // Enter reconnecting state (with debounce on first attempt to suppress flicker)
    if (attempt === 1 && hasConnectedOnce.current) {
      // First disconnect — debounce the banner to suppress HMR/boot flicker
      if (!disconnectBannerTimerRef.current) {
        disconnectBannerTimerRef.current = setTimeout(() => {
          disconnectBannerTimerRef.current = null;
          setReconnectState('reconnecting');
          setIsConnected(false);
        }, DISCONNECT_BANNER_DEBOUNCE_MS);
      }
    } else if (attempt > 1) {
      // Subsequent attempts — show immediately
      setReconnectState('reconnecting');
      setIsConnected(false);
    }

    setReconnectAttempt(attempt);

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }

    reconnectTimeoutRef.current = setTimeout(() => {
      if (enabled) {
        isReplayingRef.current = lastReceivedSeqRef.current > 0;
        void connectRef.current(true);
      }
    }, delay);
  }, [enabled]);
  scheduleReconnectRef.current = scheduleReconnect;

  /** Manual retry — resets attempt counter and tries again. */
  const manualReconnect = useCallback(() => {
    reconnectAttemptRef.current = 0;
    setReconnectState('reconnecting');
    setReconnectAttempt(1);
    isReplayingRef.current = lastReceivedSeqRef.current > 0;
    void connectRef.current(true);
  }, []);

  // --- Online/offline listener ---
  // Supplement SSE onerror with the browser's connectivity API for faster detection.
  useEffect(() => {
    const handleOnline = () => {
      // If we're in reconnecting or disconnected state, try immediately. Don't
      // touch the visible counter — let the loop's natural success/fail path
      // drive the UI. onopen will dismiss the banner cleanly from whatever
      // attempt count it was on; if the connect actually fails (e.g. backend
      // is also down), scheduleReconnect will start a real fresh 1/10 cycle.
      // Resetting setReconnectAttempt(1) here used to flash "1/10" in front
      // of the user before onopen had a chance to clear the banner.
      if (reconnectAttemptRef.current > 0 || !eventSourceRef.current || eventSourceRef.current.readyState === EventSource.CLOSED) {
        reconnectAttemptRef.current = 0;
        isReplayingRef.current = lastReceivedSeqRef.current > 0;
        void connectRef.current(true);
      }
    };

    const handleOffline = () => {
      // navigator.onLine flipped — surface the disconnect immediately instead
      // of waiting on EventSource.onerror, which on Windows can sit on the
      // OS-level TCP retry timer for 60-120s before noticing the dead socket.
      // The SSE socket itself targets localhost (still reachable on Wi-Fi
      // drop), so without this the existing "Reconnecting…" banner never
      // shows for WAN-only outages.
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (disconnectBannerTimerRef.current) {
        clearTimeout(disconnectBannerTimerRef.current);
        disconnectBannerTimerRef.current = null;
      }
      // Reset the attempt counter so scheduleReconnect bumps cleanly to 1/10,
      // 2/10, … through its normal increment path. We let scheduleReconnect
      // own both the counter and the 15s timer for the next attempt — that
      // way the cycle keeps ticking instead of dying after the first paint.
      reconnectAttemptRef.current = 0;
      scheduleReconnectRef.current();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // --- Lifecycle ---

  useEffect(() => {
    if (enabled) {
      void connect();
    } else {
      // Parked — clear banner/attempt state so a later re-enable (sign-in)
      // starts a fresh cycle instead of resuming a stale "Reconnecting… n/10".
      reconnectAttemptRef.current = 0;
      setIsConnected(null);
      setReconnectState('idle');
      setReconnectAttempt(0);
    }

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (channelErrorTimerRef.current) {
        clearTimeout(channelErrorTimerRef.current);
      }
      if (disconnectBannerTimerRef.current) {
        clearTimeout(disconnectBannerTimerRef.current);
        disconnectBannerTimerRef.current = null;
      }
    };
  }, [enabled, connect]);

  // --- Actions ---

  const clearToolEvents = useCallback(() => {
    setToolEvents([]);
  }, []);

  const clearFileDiffs = useCallback(() => {
    setFileDiffs([]);
  }, []);

  const clearThinkingSteps = useCallback(() => {
    setThinkingSteps([]);
  }, []);

  const clearSessionUpdates = useCallback(() => {
    setSessionUpdates(null);
  }, []);

  const clearChannelError = useCallback(() => {
    setChannelError(null);
    if (channelErrorTimerRef.current) {
      clearTimeout(channelErrorTimerRef.current);
      channelErrorTimerRef.current = null;
    }
  }, []);

  const clearConnectorActivated = useCallback(() => {
    setConnectorActivated(null);
  }, []);

  const clearConnectorDeactivated = useCallback(() => {
    setConnectorDeactivated(null);
  }, []);

  const clearBashApproval = useCallback(() => {
    setBashApproval(null);
  }, []);

  const resetState = useCallback(() => {
    setToolEvents([]);
    setFileDiffs([]);
    setContextUsage(null);
    setSessionCost(0);
    setThinkingSteps([]);
    setStreamingText('');
    setCurrentMessageId(null);
    setIsAgentWorking(false);
    setIsThinkingComplete(false);
    setError(null);
    setSessionUpdates(null);
    setStreamingForSessionId(null);
    setIsLoading(false);
    setChannelError(null);
    setConnectorActivated(null);
    setConnectorDeactivated(null);
    setBashApproval(null);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const setToolEventsState = useCallback((events: ToolEvent[]) => {
    setToolEvents(events);
  }, []);

  const setFileDiffsState = useCallback((diffs: FileDiff[]) => {
    setFileDiffs(diffs);
  }, []);

  const setContextUsageState = useCallback((usage: ContextUsage | null) => {
    setContextUsage(usage);
  }, []);

  const setSessionCostState = useCallback((cost: number) => {
    setSessionCost(cost);
  }, []);

  const setThinkingStepsState = useCallback((steps: ThinkingStep[]) => {
    setThinkingSteps(steps);
  }, []);

  return {
    isConnected,
    reconnectState,
    reconnectAttempt,
    maxReconnectAttempts: MAX_RECONNECT_ATTEMPTS,
    manualReconnect,
    toolEvents,
    fileDiffs,
    contextUsage,
    sessionCost,
    thinkingSteps,
    streamingText,
    currentMessageId,
    isAgentWorking,
    isThinkingComplete,
    error,
    sessionUpdates,
    streamingForSessionId,
    channelError,
    connectorActivated,
    clearConnectorActivated,
    connectorDeactivated,
    clearConnectorDeactivated,
    bashApproval,
    clearBashApproval,
    clearChannelError,
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    clearError,
    resetState,
    setToolEventsState,
    setFileDiffsState,
    setContextUsageState,
    setSessionCostState,
    setThinkingStepsState,
    setStreamingText,
    setCurrentMessageId,
    setIsAgentWorking,
    setIsThinkingComplete,
    setIsLoading,
    setStreamingForSessionId,
  };
};
