import { useState, useEffect, useRef, useCallback } from 'react';
import type {
  ToolEvent,
  FileDiff,
  ChannelErrorPayload,
  SSEAgentStreamEvent,
  SSEAgentToolEvent,
  SSEFileChangeEvent,
  SSEMessageCompleteEvent,
  SSEErrorEvent,
  SSESessionUpdatedEvent,
  SSEAgentSwitchEvent,
  SSEAgentSubtaskEvent,
} from '../types/cowork';
import type { ThinkingStep } from '../types/chat';
import type { SessionStore } from './useSessionStore';
import { API_BASE_URL } from '../api/axiosClient';

const SSE_URL = `${API_BASE_URL}/events`;

// Wider than the 3000ms reconnect interval — a successful reconnect always
// preempts the banner, killing flicker on boot/HMR while preserving real outages.
const DISCONNECT_BANNER_DEBOUNCE_MS = 5000;

interface UseCoworkSSEOptions {
  enabled?: boolean;
  store: SessionStore;
}

interface UseCoworkSSEReturn {
  isConnected: boolean | null;
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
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
  clearChannelError: () => void;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;
  clearThinkingSteps: () => void;
  clearSessionUpdates: () => void;
  resetState: () => void;
  setToolEventsState: (events: ToolEvent[]) => void;
  setFileDiffsState: (diffs: FileDiff[]) => void;
  setThinkingStepsState: (steps: ThinkingStep[]) => void;
  setStreamingText: React.Dispatch<React.SetStateAction<string>>;
  setCurrentMessageId: React.Dispatch<React.SetStateAction<string | null>>;
  setIsAgentWorking: React.Dispatch<React.SetStateAction<boolean>>;
  setIsThinkingComplete: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setStreamingForSessionId: React.Dispatch<React.SetStateAction<string | null>>;
}

export const useCoworkSSE = (options: UseCoworkSSEOptions): UseCoworkSSEReturn => {
  const { enabled = true, store } = options;

  const [isConnected, setIsConnected] = useState<boolean | null>(null);
  const hasConnectedOnce = useRef(false);
  const [toolEvents, setToolEvents] = useState<ToolEvent[]>([]);
  const [fileDiffs, setFileDiffs] = useState<FileDiff[]>([]);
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

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable ref for the store so event listeners don't go stale
  const storeRef = useRef(store);
  useEffect(() => { storeRef.current = store; }, [store]);

  // --- SSE Connection ---

  const connect = useCallback(async () => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    // Pre-check auth before creating EventSource — EventSource can't detect 401,
    // so without this check it retries forever when unauthenticated
    try {
      const probe = await fetch(SSE_URL, { method: 'GET', credentials: 'include' });
      if (probe.status === 401) {
        console.log('[SSE] Not authenticated, skipping connection');
        return;
      }
      // Abort the probe — we only needed the status code
      probe.body?.cancel();
    } catch {
      // Network error — proceed with EventSource which has its own retry logic
    }

    console.log('[SSE] Connecting to', SSE_URL);
    const eventSource = new EventSource(SSE_URL, { withCredentials: true });
    eventSourceRef.current = eventSource;

    eventSource.onopen = () => {
      console.log('[SSE] Connected');
      hasConnectedOnce.current = true;
      // Cancel any pending disconnect banner — reconnect succeeded in time
      if (disconnectBannerTimerRef.current) {
        clearTimeout(disconnectBannerTimerRef.current);
        disconnectBannerTimerRef.current = null;
      }
      setIsConnected(true);
      setError(null);
    };

    eventSource.onerror = (err) => {
      console.error('[SSE] Connection error:', err);
      // Defer the disconnect banner — only show if we don't recover within
      // DISCONNECT_BANNER_DEBOUNCE_MS. Suppresses StrictMode/HMR flicker on boot.
      if (hasConnectedOnce.current && !disconnectBannerTimerRef.current) {
        disconnectBannerTimerRef.current = setTimeout(() => {
          disconnectBannerTimerRef.current = null;
          setIsConnected(false);
        }, DISCONNECT_BANNER_DEBOUNCE_MS);
      }

      // Reset agent state on disconnect — the server may have rebooted,
      // so the session_idle event for any in-flight work will never arrive.
      // Without this, isAgentWorking/isLoading stay stuck true forever.
      setIsAgentWorking(false);
      setStreamingForSessionId(null);

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        if (enabled) {
          console.log('[SSE] Attempting reconnect...');
          connect();
        }
      }, 3000);
    };

    // --- Event Listeners (ALL events route to the store, no filtering) ---

    eventSource.addEventListener('system', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] System:', data.message);
    });

    eventSource.addEventListener('agent_stream', (e) => {
      const data: SSEAgentStreamEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processStreamEvent(data.sessionId, data);
    });

    eventSource.addEventListener('agent_tool', (e) => {
      const data: SSEAgentToolEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processToolEvent(data.sessionId, data);
    });

    eventSource.addEventListener('agent_reasoning', (e) => {
      const data = JSON.parse(e.data);
      if (!data.sessionId) return;
      console.log('[SSE] Reasoning:', data.text?.substring(0, 50));
      storeRef.current.processReasoningEvent(data.sessionId, data);
    });

    eventSource.addEventListener('thinking_complete', (e) => {
      const data = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processThinkingComplete(data.sessionId);
    });

    eventSource.addEventListener('agent_switch', (e) => {
      const data: SSEAgentSwitchEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      console.log('[SSE] Agent switch:', data.agentName);
      storeRef.current.processAgentSwitch(data.sessionId, data.agentName);
    });

    eventSource.addEventListener('agent_subtask', (e) => {
      const data: SSEAgentSubtaskEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      console.log('[SSE] Agent subtask:', data.agentName, data.description?.substring(0, 50));
      storeRef.current.processAgentSubtask(data.sessionId, data.agentName, data.description);
    });

    eventSource.addEventListener('file_change', (e) => {
      const data: SSEFileChangeEvent = JSON.parse(e.data);
      if (!data.sessionId) return;
      storeRef.current.processFileChangeEvent(data.sessionId, data);
    });

    eventSource.addEventListener('message_complete', (e) => {
      const data: SSEMessageCompleteEvent = JSON.parse(e.data);
      console.log('[SSE] Message complete:', data.id);
      // Don't set isAgentWorking = false — wait for session_idle
    });

    eventSource.addEventListener('session_idle', (e) => {
      const data = JSON.parse(e.data);
      const eventSessionId = data.sessionId;
      if (eventSessionId) {
        console.log('[SSE] Session idle:', eventSessionId);
        storeRef.current.processIdleEvent(eventSessionId);
        // Always reset global flags — processIdleEvent may skip React sync
        // if the idle session isn't registered as active yet (race condition)
        setIsAgentWorking(false);
        setStreamingForSessionId(null);
        setIsLoading(false);
      }
    });

    eventSource.addEventListener('session_status', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] Session status:', data.status);
    });

    eventSource.addEventListener('error', (e) => {
      try {
        const data: SSEErrorEvent = JSON.parse((e as MessageEvent).data);
        // Pass code if available so the frontend can do instant lookup
        const errorKey = data.code || data.message;
        if (data.sessionId) {
          storeRef.current.processError(data.sessionId, errorKey);
        }
        setError(errorKey);
      } catch {
        // Native SSE error
      }
    });

    eventSource.addEventListener('todo_updated', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] Todo updated:', data.todos?.length, 'items');
    });

    eventSource.addEventListener('file_edited', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] File edited:', data.path);
    });

    // session_updated is GLOBAL — always process (for sidebar title updates)
    eventSource.addEventListener('session_updated', (e) => {
      const data: SSESessionUpdatedEvent = JSON.parse(e.data);
      console.log('[SSE] Session updated:', data.sessionId, data.title);
      setSessionUpdates(data);
    });

    eventSource.addEventListener('channel_error', (e) => {
      const data: ChannelErrorPayload = JSON.parse(e.data);
      console.warn('[SSE] Channel error:', data.channel, data.code, data.message);
      setChannelError(data);
      // Auto-clear after 5 seconds
      if (channelErrorTimerRef.current) clearTimeout(channelErrorTimerRef.current);
      channelErrorTimerRef.current = setTimeout(() => setChannelError(null), 5000);
    });
  }, [enabled]);

  // --- Lifecycle ---

  useEffect(() => {
    if (enabled) {
      connect();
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

  const resetState = useCallback(() => {
    setToolEvents([]);
    setFileDiffs([]);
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
  }, []);

  const setToolEventsState = useCallback((events: ToolEvent[]) => {
    setToolEvents(events);
  }, []);

  const setFileDiffsState = useCallback((diffs: FileDiff[]) => {
    setFileDiffs(diffs);
  }, []);

  const setThinkingStepsState = useCallback((steps: ThinkingStep[]) => {
    setThinkingSteps(steps);
  }, []);

  return {
    isConnected,
    toolEvents,
    fileDiffs,
    thinkingSteps,
    streamingText,
    currentMessageId,
    isAgentWorking,
    isThinkingComplete,
    error,
    sessionUpdates,
    streamingForSessionId,
    channelError,
    clearChannelError,
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    resetState,
    setToolEventsState,
    setFileDiffsState,
    setThinkingStepsState,
    setStreamingText,
    setCurrentMessageId,
    setIsAgentWorking,
    setIsThinkingComplete,
    setIsLoading,
    setStreamingForSessionId,
  };
};
