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

// --- Hook ---

export const useCoworkSSE = (enabled: boolean = true): UseCoworkSSEReturn => {
  const [isConnected, setIsConnected] = useState(false);
  const [toolEvents, setToolEvents] = useState<ToolEvent[]>([]);
  const [fileDiffs, setFileDiffs] = useState<FileDiff[]>([]);
  const [thinkingSteps, setThinkingSteps] = useState<ThinkingStep[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [currentMessageId, setCurrentMessageId] = useState<string | null>(null);
  const [isAgentWorking, setIsAgentWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionUpdates, setSessionUpdates] = useState<SSESessionUpdatedEvent | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- Event Handlers ---

  const handleAgentStream = useCallback((data: SSEAgentStreamEvent) => {
    setStreamingText(data.text);
    setCurrentMessageId(data.messageId || data.id);
    setIsAgentWorking(true);

    if (data.isFinal) {
      setIsAgentWorking(false);
    }
  }, []);

  const handleAgentReasoning = useCallback((data: { id: string; messageId?: string; text: string; isNew?: boolean }) => {
    // Always replace with latest reasoning - only show current thought
    const reasoningStep: ThinkingStep = {
        id: 'current-reasoning',
        title: 'Thinking',
        subEvents: [{
        type: 'log',
        text: data.text,
        }],
    };
    
    // Replace entire array with just the latest reasoning
    setThinkingSteps([reasoningStep]);
    
    setIsAgentWorking(true);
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
      data: data.data,
      timestamp: Date.now(),
    };

    setToolEvents((prev) => {
      // Update existing or add new
      const existingIndex = prev.findIndex((t) => t.id === toolEvent.id);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = toolEvent;
        return updated;
      }
      return [...prev, toolEvent];
    });

    // If this is a diff/edit tool with diff data, also add to fileDiffs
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
          // Update existing file or add new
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
      // Update existing file or add new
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
    setIsAgentWorking(false);
    setCurrentMessageId(null);
    // Don't clear thinking steps - keep them for the completed message
  }, []);

  const handleSessionIdle = useCallback(() => {
    console.log('[SSE] Session idle');
    setIsAgentWorking(false);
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
      
      // Attempt reconnect after 3 seconds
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
        // Native SSE error, not our custom error event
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

  }, [enabled, handleAgentStream, handleAgentTool, handleAgentReasoning, handleFileChange, handleMessageComplete, handleSessionIdle, handleError, handleSessionUpdated]);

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
    setError(null);
    setSessionUpdates(null);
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