// hooks/useSSEEventHandlers.ts

import { useRef, useCallback } from 'react';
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

// --- Dependencies from the parent hook's state setters ---

interface SSEStateDeps {
  setStreamingText: React.Dispatch<React.SetStateAction<string>>;
  setCurrentMessageId: React.Dispatch<React.SetStateAction<string | null>>;
  setIsAgentWorking: React.Dispatch<React.SetStateAction<boolean>>;
  setIsThinkingComplete: React.Dispatch<React.SetStateAction<boolean>>;
  setThinkingSteps: React.Dispatch<React.SetStateAction<ThinkingStep[]>>;
  setToolEvents: React.Dispatch<React.SetStateAction<ToolEvent[]>>;
  setFileDiffs: React.Dispatch<React.SetStateAction<FileDiff[]>>;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  setSessionUpdates: React.Dispatch<React.SetStateAction<SSESessionUpdatedEvent | null>>;
}

export const useSSEEventHandlers = (state: SSEStateDeps) => {
  // Track current reasoning header and content
  const currentReasoningRef = useRef<{
    messageId: string;
    currentHeader: string | null;
    text: string;
  } | null>(null);

  // Track text parts by ID for accumulation (multiple text parts per message)
  const textPartsRef = useRef<Map<string, string>>(new Map());
  const currentTextMessageIdRef = useRef<string | null>(null);

  // Accumulated text from previous agent streams (different messageIds) within the same turn
  const previousStreamsTextRef = useRef<string>('');
  const STREAM_SEPARATOR = '\n\n---\n\n';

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
    const messageId = data.messageId || 'unknown';
    const partId = data.id;

    // If this is a new messageId (new agent stream within the same turn),
    // save the current stream's text and start accumulating the new stream
    if (currentTextMessageIdRef.current !== null && currentTextMessageIdRef.current !== messageId) {
      // Build current stream's accumulated text before clearing
      const currentPartIds = Array.from(textPartsRef.current.keys()).sort();
      const currentText = currentPartIds
        .map(id => textPartsRef.current.get(id))
        .filter(Boolean)
        .join('\n\n');

      if (currentText) {
        previousStreamsTextRef.current = previousStreamsTextRef.current
          ? previousStreamsTextRef.current + STREAM_SEPARATOR + currentText
          : currentText;
      }

      textPartsRef.current.clear();
      currentTextMessageIdRef.current = messageId;
    } else if (currentTextMessageIdRef.current === null) {
      currentTextMessageIdRef.current = messageId;
    }

    // Store/update this text part by its ID
    if (partId && data.text) {
      textPartsRef.current.set(partId, data.text);
    }

    // Build accumulated text from current stream's parts
    const allPartIds = Array.from(textPartsRef.current.keys()).sort();
    const currentStreamText = allPartIds
      .map(id => textPartsRef.current.get(id))
      .filter(Boolean)
      .join('\n\n');

    // Combine previous streams + current stream with separator
    const accumulatedText = previousStreamsTextRef.current
      ? previousStreamsTextRef.current + STREAM_SEPARATOR + currentStreamText
      : currentStreamText;

    // Handle OpenCode format (with streamStatus)
    if (data.streamStatus === 'start') {
      state.setStreamingText(accumulatedText);
      state.setCurrentMessageId(messageId);
      state.setIsAgentWorking(true);
      state.setIsThinkingComplete(true);
    } else if (data.streamStatus === 'streaming') {
      state.setStreamingText(accumulatedText);
      state.setIsAgentWorking(true);
    } else if (data.streamStatus === 'end' || data.streamStatus === 'complete') {
      state.setStreamingText(accumulatedText);
    }
    // Handle simple chat format (with isNew/delta)
    else if (data.isNew !== undefined || data.delta !== undefined) {
      state.setStreamingText(accumulatedText);
      state.setCurrentMessageId(messageId);
      state.setIsAgentWorking(true);
      state.setIsThinkingComplete(true);
    }

    // Handle thinkingComplete flag from backend
    if (data.thinkingComplete) {
      state.setIsThinkingComplete(true);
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
    state.setThinkingSteps(updatedSteps);

    state.setCurrentMessageId(messageId);
    state.setIsAgentWorking(true);

    // If backend signals text has started, mark thinking complete
    if (data.textStarted) {
      state.setIsThinkingComplete(true);
    }
  }, [extractFirstHeader, buildThinkingSteps]);

  const handleThinkingComplete = useCallback((data: { messageId?: string; sessionId?: string }) => {
    console.log('[SSE] Thinking complete:', data.messageId);
    state.setIsThinkingComplete(true);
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

    state.setToolEvents((prev) => {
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

        state.setFileDiffs((prev) => {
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

    state.setIsAgentWorking(true);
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

    state.setFileDiffs((prev) => {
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
    state.setIsAgentWorking(false);
    state.setCurrentMessageId(null);
    // Clear current reasoning and text parts for next message
    currentReasoningRef.current = null;
    textPartsRef.current.clear();
    currentTextMessageIdRef.current = null;
    previousStreamsTextRef.current = '';
  }, []);

  const handleError = useCallback((data: SSEErrorEvent) => {
    console.error('[SSE] Error:', data.message);
    state.setError(data.message);
    state.setIsAgentWorking(false);
  }, []);

  const handleSessionUpdated = useCallback((data: SSESessionUpdatedEvent) => {
    console.log('[SSE] Session updated:', data.sessionId, data.title);
    state.setSessionUpdates(data);
  }, []);

  return {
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
  };
};
