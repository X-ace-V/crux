// hooks/useCoworkSSE.ts

import { useState, useEffect, useRef, useCallback } from 'react';
import type {
  ToolEvent,
  FileDiff,
  SSEAgentStreamEvent,
  SSEAgentToolEvent,
  SSEFileChangeEvent,
  SSEMessageCompleteEvent,
  SSEErrorEvent,
  SSESessionUpdatedEvent,
} from '../types/cowork';
import type { ThinkingStep } from '../types/chat';
import { useSSEEventHandlers } from './useCoworkSSEEventHandlers';

const SSE_URL = 'http://localhost:3000/api/events';

// --- Interface ---

interface UseCoworkSSEOptions {
  enabled?: boolean;
  activeSessionId?: string | null;
  onIdleWhileAway?: (sessionId: string) => void;
  /** Buffer streaming text for background sessions */
  bufferBackgroundText?: (sessionId: string, partId: string, text: string, messageId: string) => void;
}

interface UseCoworkSSEReturn {
  isConnected: boolean;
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
  clearToolEvents: () => void;
  clearFileDiffs: () => void;
  clearThinkingSteps: () => void;
  clearSessionUpdates: () => void;
  resetState: () => void;
  setToolEventsState: (events: ToolEvent[]) => void;
  setFileDiffsState: (diffs: FileDiff[]) => void;
  setThinkingStepsState: (steps: ThinkingStep[]) => void;
  /** Immediately update the SSE session filter (bypasses React async state) */
  setActiveSessionIdImmediate: (id: string | null) => void;
}

// --- Hook ---

export const useCoworkSSE = (options: UseCoworkSSEOptions = {}): UseCoworkSSEReturn => {
  const { enabled = true, activeSessionId = null, onIdleWhileAway, bufferBackgroundText } = options;

  const [isConnected, setIsConnected] = useState(false);
  const [toolEvents, setToolEvents] = useState<ToolEvent[]>([]);
  const [fileDiffs, setFileDiffs] = useState<FileDiff[]>([]);
  const [thinkingSteps, setThinkingSteps] = useState<ThinkingStep[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [currentMessageId, setCurrentMessageId] = useState<string | null>(null);
  const [isAgentWorking, setIsAgentWorking] = useState(false);
  const [isThinkingComplete, setIsThinkingComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionUpdates, setSessionUpdates] = useState<SSESessionUpdatedEvent | null>(null);
  // Track which session the current streaming data belongs to
  const [streamingForSessionId, setStreamingForSessionId] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Refs for values accessed inside event listeners (avoids stale closures)
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const onIdleWhileAwayRef = useRef(onIdleWhileAway);

  const bufferBackgroundTextRef = useRef(bufferBackgroundText);

  // Keep refs in sync
  useEffect(() => { activeSessionIdRef.current = activeSessionId; }, [activeSessionId]);
  useEffect(() => { onIdleWhileAwayRef.current = onIdleWhileAway; }, [onIdleWhileAway]);
  useEffect(() => { bufferBackgroundTextRef.current = bufferBackgroundText; }, [bufferBackgroundText]);

  // Helper: check if an event belongs to the active session
  const isActiveSession = (eventSessionId?: string): boolean => {
    // No sessionId on event — accept (system events, etc.)
    if (!eventSessionId) return true;
    // No active session (new chat / fresh state) — reject session-specific events
    // so background streams don't bleed into an empty chat view.
    if (!activeSessionIdRef.current) return false;
    return eventSessionId === activeSessionIdRef.current;
  };

  // Event handlers (extracted to separate hook)
  const {
    currentReasoningRef,
    textPartsRef,
    currentTextMessageIdRef,
    previousStreamsTextRef,
    handleAgentStream,
    handleAgentReasoning,
    handleThinkingComplete,
    handleAgentTool,
    handleFileChange,
    handleMessageComplete,
    handleSessionIdle,
    handleError,
    handleSessionUpdated,
  } = useSSEEventHandlers({
    setStreamingText,
    setCurrentMessageId,
    setIsAgentWorking,
    setIsThinkingComplete,
    setThinkingSteps,
    setToolEvents,
    setFileDiffs,
    setError,
    setSessionUpdates,
  });

  // --- SSE Connection ---

  const connect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    console.log('[SSE] Connecting to', SSE_URL);
    const eventSource = new EventSource(SSE_URL, { withCredentials: true });
    eventSourceRef.current = eventSource;

    eventSource.onopen = () => {
      console.log('[SSE] Connected');
      setIsConnected(true);
      setError(null);
    };

    eventSource.onerror = (err) => {
      console.error('[SSE] Connection error:', err);
      setIsConnected(false);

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

    // --- Event Listeners (with session filtering) ---

    eventSource.addEventListener('system', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] System:', data.message);
    });

    eventSource.addEventListener('agent_stream', (e) => {
      const data: SSEAgentStreamEvent = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) {
        // Buffer text for background sessions instead of dropping
        if (data.sessionId && data.id && data.text) {
          bufferBackgroundTextRef.current?.(data.sessionId, data.id, data.text, data.messageId || 'unknown');
        }
        return;
      }
      if (data.sessionId) setStreamingForSessionId(data.sessionId);
      handleAgentStream(data);
    });

    eventSource.addEventListener('agent_tool', (e) => {
      const data: SSEAgentToolEvent = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) return;
      handleAgentTool(data);
    });

    eventSource.addEventListener('agent_reasoning', (e) => {
      const data = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) return;
      if (data.sessionId) setStreamingForSessionId(data.sessionId);
      console.log('[SSE] Reasoning:', data.text?.substring(0, 50));
      handleAgentReasoning(data);
    });

    eventSource.addEventListener('thinking_complete', (e) => {
      const data = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) return;
      handleThinkingComplete(data);
    });

    eventSource.addEventListener('file_change', (e) => {
      const data: SSEFileChangeEvent = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) return;
      handleFileChange(data);
    });

    eventSource.addEventListener('message_complete', (e) => {
      const data: SSEMessageCompleteEvent = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) return;
      handleMessageComplete(data);
    });

    eventSource.addEventListener('session_idle', (e) => {
      const data = JSON.parse(e.data);
      const eventSessionId = data.sessionId;

      if (isActiveSession(eventSessionId)) {
        // Active session went idle — process normally
        handleSessionIdle();
      } else if (eventSessionId) {
        // Background session went idle — notify cache for deferred refresh
        console.log('[SSE] Background session idle:', eventSessionId);
        onIdleWhileAwayRef.current?.(eventSessionId);
      }
    });

    eventSource.addEventListener('session_status', (e) => {
      const data = JSON.parse(e.data);
      if (!isActiveSession(data.sessionId)) return;
      console.log('[SSE] Session status:', data.status);
    });

    eventSource.addEventListener('error', (e) => {
      try {
        const data: SSEErrorEvent = JSON.parse((e as MessageEvent).data);
        if (!isActiveSession(data.sessionId)) return;
        handleError(data);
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
      handleSessionUpdated(data);
    });
  }, [
    enabled,
    handleAgentStream,
    handleAgentTool,
    handleAgentReasoning,
    handleThinkingComplete,
    handleFileChange,
    handleMessageComplete,
    handleSessionIdle,
    handleError,
    handleSessionUpdated,
  ]);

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
    currentReasoningRef.current = null;
  }, []);

  const clearSessionUpdates = useCallback(() => {
    setSessionUpdates(null);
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
    currentReasoningRef.current = null;
    textPartsRef.current.clear();
    currentTextMessageIdRef.current = null;
    previousStreamsTextRef.current = '';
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

  // Immediately update the SSE session filter ref (synchronous, no render cycle)
  const setActiveSessionIdImmediate = useCallback((id: string | null) => {
    activeSessionIdRef.current = id;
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
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    resetState,
    setToolEventsState,
    setFileDiffsState,
    setThinkingStepsState,
    setActiveSessionIdImmediate,
  };
};
