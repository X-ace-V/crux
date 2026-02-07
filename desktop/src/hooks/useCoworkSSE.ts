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
  thinkingHistory: ThinkingStep[];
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

/**
 * Parse reasoning text with markdown headers into ONE thinking step with multiple sub-events
 */
const parseReasoningSteps = (text: string, baseId: string): ThinkingStep[] => {
  if (!text || text.trim() === '') return [];

  // Split by markdown headers pattern: **Header**
  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  
  let match;
  const headers: { title: string; index: number }[] = [];
  
  // Find all headers
  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({
      title: match[1].trim(),
      index: match.index,
    });
  }

  // If no headers found, return entire text as one step
  if (headers.length === 0) {
    return [{
      id: baseId,
      title: 'Thinking',
      subEvents: [{
        type: 'log',
        text: text.trim(),
      }],
    }];
  }

  // Extract content between headers and create sub-events
  const subEvents: SubEvent[] = [];
  
  for (let i = 0; i < headers.length; i++) {
    const currentHeader = headers[i];
    const nextHeader = headers[i + 1];
    
    // Get content from after this header to before next header (or end)
    const startPos = currentHeader.index + currentHeader.title.length + 4;
    const endPos = nextHeader ? nextHeader.index : text.length;
    
    const content = text.slice(startPos, endPos).trim();
    
    // Add as a sub-event with the header as a status
    if (content) {
      subEvents.push({
        type: 'status',  // or 'log', depending on your UI
        text: `**${currentHeader.title}**\n${content}`,
      });
    }
  }

  // Return ONE thinking step with all sub-events
  return [{
    id: baseId,
    title: 'Thinking',
    subEvents,
  }];
};

// --- Hook ---

export const useCoworkSSE = (enabled: boolean = true): UseCoworkSSEReturn => {
  const [isConnected, setIsConnected] = useState(false);
  const [toolEvents, setToolEvents] = useState<ToolEvent[]>([]);
  const [fileDiffs, setFileDiffs] = useState<FileDiff[]>([]);
  const [thinkingSteps, setThinkingSteps] = useState<ThinkingStep[]>([]);
  const [thinkingHistory, setThinkingHistory] = useState<ThinkingStep[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [currentMessageId, setCurrentMessageId] = useState<string | null>(null);
  const [isAgentWorking, setIsAgentWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionUpdates, setSessionUpdates] = useState<SSESessionUpdatedEvent | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- Event Handlers ---

  const handleAgentStream = useCallback((data: SSEAgentStreamEvent) => {
    // When text stream starts
    if (data.streamStatus === 'start') {
      setStreamingText(data.text);
      setCurrentMessageId(data.messageId || data.id);
      setIsAgentWorking(true);
    }
    
    // When text continues streaming
    else if (data.streamStatus === 'streaming') {
      setStreamingText(data.text);  // Update with latest text
      setIsAgentWorking(true);
    }
    
    // When text stream ends
    else if (data.streamStatus === 'end') {
      setStreamingText(data.text);  // Final text
      // Keep isAgentWorking true - will be set false by message_complete
    }
  }, []);

  const handleAgentReasoning = useCallback((data: {
    id: string;
    messageId?: string;
    text: string;
    contentType?: string;
    streamStatus?: string;
    isNew?: boolean;
  }) => {
    // Parse the reasoning text into structured steps
    const parsedSteps = parseReasoningSteps(data.text, data.id);

    // When new reasoning starts
    if (data.streamStatus === 'start') {
      // REPLACE current display with new parsed reasoning
      setThinkingSteps(parsedSteps);
      setIsAgentWorking(true);
    }
    
    // When reasoning continues
    else if (data.streamStatus === 'streaming') {
      // UPDATE current display with latest parsed steps
      setThinkingSteps(parsedSteps);
    }
    
    // When reasoning ends
    else if (data.streamStatus === 'end') {
      // Keep it visible in current display
      setThinkingSteps(parsedSteps);
      
      // ADD all parsed steps to full history (accumulate)
      setThinkingHistory(prev => {
        // Add each parsed step to history if not already there
        const newSteps = parsedSteps.filter(
          step => !prev.some(existing => existing.id === step.id)
        );
        return [...prev, ...newSteps];
      });
    }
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
    setThinkingHistory([]);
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
    thinkingHistory,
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