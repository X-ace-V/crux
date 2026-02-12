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

  // Track current reasoning header and content
  const currentReasoningRef = useRef<{
    messageId: string;
    currentHeader: string | null;
    text: string;
  } | null>(null);

  // --- Helper: Extract the first header from reasoning text ---
  const extractFirstHeader = useCallback((text: string): string | null => {
    if (!text) return null;
    const headerMatch = text.match(/^\*\*(.+?)\*\*/m);
    return headerMatch ? headerMatch[1].trim() : null;
  }, []);

  // --- Build thinking steps from current reasoning ---
  // Creates ONE ThinkingStep PER header found in the text
  const buildThinkingSteps = useCallback((messageId: string, text: string): ThinkingStep[] => {
    if (!text || text.trim() === '') return [];

    const headerRegex = /^\*\*(.+?)\*\*$/gm;
    let match;
    const headers: { title: string; index: number }[] = [];

    while ((match = headerRegex.exec(text)) !== null) {
      headers.push({ title: match[1].trim(), index: match.index });
    }

    // No headers found - create single step with raw text
    if (headers.length === 0) {
      return [{
        id: `thinking-${messageId}-0`,
        title: 'Thinking',
        subEvents: [{ type: 'log', text: text.trim() }],
        isCoworkMode: true,
      }];
    }

    // Create one ThinkingStep per header
    const steps: ThinkingStep[] = [];

    for (let i = 0; i < headers.length; i++) {
      const currentHeader = headers[i];
      const nextHeader = headers[i + 1];
      const startPos = currentHeader.index + currentHeader.title.length + 4; // skip "**title**"
      const endPos = nextHeader ? nextHeader.index : text.length;
      const content = text.slice(startPos, endPos).trim();

      steps.push({
        id: `thinking-${messageId}-${i}`,
        title: currentHeader.title,  // Actual header as title
        subEvents: content ? [{ type: 'status', text: content }] : [],
        isCoworkMode: true,
      });
    }

    return steps;
  }, []);

  // --- Event Handlers ---

  const handleAgentStream = useCallback((data: SSEAgentStreamEvent) => {
    const messageId = data.messageId || data.id;

    // Handle OpenCode format (with streamStatus)
    if (data.streamStatus === 'start') {
      setStreamingText(data.text);
      setCurrentMessageId(messageId);
      setIsAgentWorking(true);
      setIsThinkingComplete(true);
    } else if (data.streamStatus === 'streaming') {
      setStreamingText(data.text);
      setIsAgentWorking(true);
    } else if (data.streamStatus === 'end' || data.streamStatus === 'complete') {
      setStreamingText(data.text);
    } 
    // Handle simple chat format (with isNew/delta)
    else if (data.isNew !== undefined || data.delta !== undefined) {
      setStreamingText(data.text);
      setCurrentMessageId(messageId);
      setIsAgentWorking(true);
      setIsThinkingComplete(true);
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
    const incomingText = data.text || '';
    // Detect header to decide replace vs updat
    const incomingHeader = extractFirstHeader(incomingText);
    const currentReasoning = currentReasoningRef.current;

    // Check if this is a NEW reasoning block (different header or different message)
    const isNewMessage = !currentReasoning || currentReasoning.messageId !== messageId;
    const isNewHeader = currentReasoning && 
                        currentReasoning.messageId === messageId && 
                        incomingHeader && 
                        currentReasoning.currentHeader !== incomingHeader;

    if (isNewMessage || isNewHeader) {
      // reasoning block - REPLACE
      console.log('[SSE] New reasoning block:', incomingHeader || 'no header');
      
      currentReasoningRef.current = {
        messageId,
        currentHeader: incomingHeader,
        text: incomingText,
      };
    } else {
      // SAME reasoning block - UPDATE content
      if (currentReasoningRef.current) {
        currentReasoningRef.current.text = incomingText;
      }
    }

    // Build and set thinking steps from current reasoning
    const updatedSteps = buildThinkingSteps(messageId, incomingText);
    setThinkingSteps(updatedSteps);

    setCurrentMessageId(messageId);
    setIsAgentWorking(true);

    // If backend signals text has started, mark thinking complete
    if (data.textStarted) {
      setIsThinkingComplete(true);
    }
  }, [extractFirstHeader, buildThinkingSteps]);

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
    // Clear current reasoning for next message
    currentReasoningRef.current = null;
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
    currentReasoningRef.current = null;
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