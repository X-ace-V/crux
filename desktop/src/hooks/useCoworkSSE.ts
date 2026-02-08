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
import type { ThinkingStep, SubEvent } from '../types/chat';

const SSE_URL = 'http://localhost:3000/api/events';

// --- Interface ---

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
  clearToolEvents: () => void;
  clearFileDiffs: () => void;
  clearThinkingSteps: () => void;
  clearSessionUpdates: () => void;
  resetState: () => void;
  setToolEventsState: (events: ToolEvent[]) => void;
  setFileDiffsState: (diffs: FileDiff[]) => void;
  setThinkingStepsState: (steps: ThinkingStep[]) => void;
}

/**
 * Parse reasoning text with markdown headers into sub-events
 */
const parseReasoningToSubEvents = (text: string): SubEvent[] => {
  if (!text || text.trim() === '') return [];

  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  let match;
  const headers: { title: string; index: number }[] = [];

  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({ title: match[1].trim(), index: match.index });
  }

  if (headers.length === 0) {
    return [{ type: 'log', text: text.trim() }];
  }

  const subEvents: SubEvent[] = [];

  for (let i = 0; i < headers.length; i++) {
    const currentHeader = headers[i];
    const nextHeader = headers[i + 1];
    const startPos = currentHeader.index + currentHeader.title.length + 4;
    const endPos = nextHeader ? nextHeader.index : text.length;
    const content = text.slice(startPos, endPos).trim();

    if (content) {
      subEvents.push({
        type: 'status',
        text: `**${currentHeader.title}**\n${content}`,
      });
    }
  }

  return subEvents;
};

// --- Hook ---

export const useCoworkSSE = (enabled: boolean = true): UseCoworkSSEReturn => {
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

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track accumulated reasoning per message (keyed by messageId)
  const reasoningAccumulatorRef = useRef<Map<string, Map<string, string>>>(new Map());

  // --- Helper: Get or create reasoning map for a message ---
  const getReasoningMap = useCallback((messageId: string): Map<string, string> => {
    if (!reasoningAccumulatorRef.current.has(messageId)) {
      reasoningAccumulatorRef.current.set(messageId, new Map());
    }
    return reasoningAccumulatorRef.current.get(messageId)!;
  }, []);

  // --- Helper: Build thinking steps from accumulated reasoning ---
  const buildThinkingSteps = useCallback((messageId: string): ThinkingStep[] => {
    const reasoningMap = reasoningAccumulatorRef.current.get(messageId);
    if (!reasoningMap || reasoningMap.size === 0) return [];

    // Combine all reasoning parts into sub-events
    const allSubEvents: SubEvent[] = [];

    // Sort by partId to maintain order (partIds are typically ordered)
    const sortedEntries = Array.from(reasoningMap.entries());

    for (const [, text] of sortedEntries) {
      const subEvents = parseReasoningToSubEvents(text);
      allSubEvents.push(...subEvents);
    }

    // Return ONE thinking step with all accumulated sub-events
    return [{
      id: `thinking-${messageId}`,
      title: 'Thinking',
      subEvents: allSubEvents,
    }];
  }, []);

  // --- Event Handlers ---

  const handleAgentStream = useCallback((data: SSEAgentStreamEvent) => {
    const messageId = data.messageId || data.id;

    if (data.streamStatus === 'start') {
      setStreamingText(data.text);
      setCurrentMessageId(messageId);
      setIsAgentWorking(true);
      // Text started = thinking is complete
      setIsThinkingComplete(true);
    } else if (data.streamStatus === 'streaming') {
      setStreamingText(data.text);
      setIsAgentWorking(true);
    } else if (data.streamStatus === 'end' || data.streamStatus === 'complete') {
      setStreamingText(data.text);
    }

    // Handle thinkingComplete flag from backend
    if (data.thinkingComplete) {
      setIsThinkingComplete(true);
    }
  }, []);

  const handleAgentReasoning = useCallback((data: {
    id: string;
    messageId?: string;
    text: string;
    contentType?: string;
    streamStatus?: string;
    isNew?: boolean;
    textStarted?: boolean;
  }) => {
    const messageId = data.messageId || 'unknown';
    const partId = data.id;

    // Get the reasoning map for this message
    const reasoningMap = getReasoningMap(messageId);

    // ACCUMULATE: Update or add this reasoning part
    reasoningMap.set(partId, data.text);

    // Rebuild thinking steps from ALL accumulated reasoning
    const updatedSteps = buildThinkingSteps(messageId);
    setThinkingSteps(updatedSteps);

    setCurrentMessageId(messageId);
    setIsAgentWorking(true);

    // If backend signals text has started, mark thinking complete
    if (data.textStarted) {
      setIsThinkingComplete(true);
    }
  }, [getReasoningMap, buildThinkingSteps]);

  const handleThinkingComplete = useCallback((data: { messageId?: string; sessionId?: string }) => {
    console.log('[SSE] Thinking complete:', data.messageId);
    setIsThinkingComplete(true);
  }, []);

  const handleAgentTool = useCallback((data: SSEAgentToolEvent) => {
    const toolEvent: ToolEvent = {
      id: data.id,
      messageId: data.messageId,
      callId: data.callId,
      tool: data.tool,
      status: data.status,
      displayType: data.displayType,
      title: data.title,
      data: data.data || {},
      timestamp: Date.now(),
    };

    setToolEvents((prev) => {
      const existingIndex = prev.findIndex((t) => t.id === toolEvent.id);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = toolEvent;
        return updated;
      }
      return [...prev, toolEvent];
    });

    // Handle diff/edit tools
    if (
      (data.displayType === 'diff' || data.tool === 'edit' || data.tool === 'patch') &&
      data.status === 'completed' &&
      data.data?.filePath
    ) {
      const diffContent = data.data.diff || data.data.patch || '';

      if (diffContent) {
        const fileDiff: FileDiff = {
          id: `diff-${data.id}`,
          path: data.data.filePath,
          operation: 'modified',
          summary: {
            added: data.data.additions || 0,
            removed: data.data.deletions || 0,
          },
          hunks: [],
          raw: diffContent,
          timestamp: Date.now(),
        };

        setFileDiffs((prev) => {
          const existingIndex = prev.findIndex((d) => d.path === fileDiff.path);
          if (existingIndex >= 0) {
            const updated = [...prev];
            updated[existingIndex] = fileDiff;
            return updated;
          }
          return [...prev, fileDiff];
        });
      }
    }

    setIsAgentWorking(true);
  }, []);

  const handleFileChange = useCallback((data: SSEFileChangeEvent) => {
    if (!data.path) return;

    const fileDiff: FileDiff = {
      id: `diff-${Date.now()}-${data.path}`,
      path: data.path,
      operation: data.operation || 'modified',
      summary: data.summary || { added: 0, removed: 0 },
      hunks: data.hunks || [],
      raw: data.raw,
      timestamp: Date.now(),
    };

    setFileDiffs((prev) => {
      const existingIndex = prev.findIndex((d) => d.path === fileDiff.path);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = fileDiff;
        return updated;
      }
      return [...prev, fileDiff];
    });
  }, []);

  const handleMessageComplete = useCallback((data: SSEMessageCompleteEvent) => {
    console.log('[SSE] Message complete:', data.id);
    // DON'T set isAgentWorking = false here!
    // Wait for session_idle to ensure all parts have arrived
  }, []);

  const handleSessionIdle = useCallback(() => {
    console.log('[SSE] Session idle - all work complete');
    setIsAgentWorking(false);
    setCurrentMessageId(null);
    // Clear the reasoning accumulator for next message
    reasoningAccumulatorRef.current.clear();
  }, []);

  const handleError = useCallback((data: SSEErrorEvent) => {
    console.error('[SSE] Error:', data.message);
    setError(data.message);
    setIsAgentWorking(false);
  }, []);

  const handleSessionUpdated = useCallback((data: SSESessionUpdatedEvent) => {
    console.log('[SSE] Session updated:', data.sessionId, data.title);
    setSessionUpdates(data);
  }, []);

  // --- SSE Connection ---

  const connect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    console.log('[SSE] Connecting to', SSE_URL);
    const eventSource = new EventSource(SSE_URL);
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

    // --- Event Listeners ---

    eventSource.addEventListener('system', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] System:', data.message);
    });

    eventSource.addEventListener('agent_stream', (e) => {
      const data: SSEAgentStreamEvent = JSON.parse(e.data);
      handleAgentStream(data);
    });

    eventSource.addEventListener('agent_tool', (e) => {
      const data: SSEAgentToolEvent = JSON.parse(e.data);
      handleAgentTool(data);
    });

    eventSource.addEventListener('agent_reasoning', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] Reasoning:', data.text?.substring(0, 50));
      handleAgentReasoning(data);
    });

    eventSource.addEventListener('thinking_complete', (e) => {
      const data = JSON.parse(e.data);
      handleThinkingComplete(data);
    });

    eventSource.addEventListener('file_change', (e) => {
      const data: SSEFileChangeEvent = JSON.parse(e.data);
      handleFileChange(data);
    });

    eventSource.addEventListener('message_complete', (e) => {
      const data: SSEMessageCompleteEvent = JSON.parse(e.data);
      handleMessageComplete(data);
    });

    eventSource.addEventListener('session_idle', () => {
      handleSessionIdle();
    });

    eventSource.addEventListener('session_status', (e) => {
      const data = JSON.parse(e.data);
      console.log('[SSE] Session status:', data.status);
    });

    eventSource.addEventListener('error', (e) => {
      try {
        const data: SSEErrorEvent = JSON.parse((e as MessageEvent).data);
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
    reasoningAccumulatorRef.current.clear();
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
    reasoningAccumulatorRef.current.clear();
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
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    resetState,
    setToolEventsState,
    setFileDiffsState,
    setThinkingStepsState,
  };
};