// hooks/useSessionCache.ts
// Per-session state caching for instant switching between active sessions.
// Also buffers streaming text for background sessions so data isn't lost.

import { useRef, useCallback } from 'react';
import type { Message, ThinkingStep } from '../types/chat';
import type { ToolEvent, FileDiff } from '../types/cowork';

export interface SessionSnapshot {
  messages: Message[];
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  thinkingSteps: ThinkingStep[];
}

/** Accumulated streaming state for a background session */
interface BackgroundStreamState {
  textParts: Map<string, string>;
  currentMessageId: string | null;
  /** Accumulated text from previous agent streams (different messageIds) within the same turn */
  previousStreamsText: string;
}

const STREAM_SEPARATOR = '\n\n---\n\n';

export const useSessionCache = () => {
  const cacheRef = useRef<Map<string, SessionSnapshot>>(new Map());
  // Sessions that fired session_idle while user was viewing a different session
  const idleWhileAwayRef = useRef<Set<string>>(new Set());
  // Streaming text accumulation for background sessions
  const bgStreamRef = useRef<Map<string, BackgroundStreamState>>(new Map());

  const saveSnapshot = useCallback((sessionId: string, snapshot: SessionSnapshot) => {
    cacheRef.current.set(sessionId, snapshot);
  }, []);

  const getSnapshot = useCallback((sessionId: string): SessionSnapshot | undefined => {
    return cacheRef.current.get(sessionId);
  }, []);

  const hasSnapshot = useCallback((sessionId: string): boolean => {
    return cacheRef.current.has(sessionId);
  }, []);

  const clearSnapshot = useCallback((sessionId: string) => {
    cacheRef.current.delete(sessionId);
  }, []);

  const markIdleWhileAway = useCallback((sessionId: string) => {
    idleWhileAwayRef.current.add(sessionId);
    // When a background session goes idle, apply accumulated streaming text
    // to the cached snapshot so restore picks it up.
    const bgState = bgStreamRef.current.get(sessionId);
    const snapshot = cacheRef.current.get(sessionId);
    if (bgState && (bgState.textParts.size > 0 || bgState.previousStreamsText) && snapshot) {
      // Build current stream's text
      const allPartIds = Array.from(bgState.textParts.keys()).sort();
      const currentStreamText = allPartIds
        .map(id => bgState.textParts.get(id))
        .filter(Boolean)
        .join('\n\n');

      // Combine previous streams + current stream
      let accumulatedText = '';
      if (bgState.previousStreamsText && currentStreamText) {
        accumulatedText = bgState.previousStreamsText + STREAM_SEPARATOR + currentStreamText;
      } else {
        accumulatedText = bgState.previousStreamsText || currentStreamText;
      }

      if (accumulatedText) {
        const msgs = [...snapshot.messages];
        const lastMsg = msgs[msgs.length - 1];
        if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
          // Update existing streaming agent message
          msgs[msgs.length - 1] = { ...lastMsg, content: accumulatedText, isStreaming: false };
        } else if (!lastMsg || lastMsg.role === 'user') {
          // Agent message was never created — add it
          msgs.push({
            role: 'agent',
            content: accumulatedText,
            isStreaming: false,
            isAgentMode: true,
          });
        }
        cacheRef.current.set(sessionId, { ...snapshot, messages: msgs });
      }
    }
    // Clean up background stream state
    bgStreamRef.current.delete(sessionId);
  }, []);

  const wasIdleWhileAway = useCallback((sessionId: string): boolean => {
    return idleWhileAwayRef.current.has(sessionId);
  }, []);

  const clearIdleWhileAway = useCallback((sessionId: string) => {
    idleWhileAwayRef.current.delete(sessionId);
  }, []);

  // --- Background streaming accumulation ---

  /** Buffer a streaming text part for a background session */
  const bufferBackgroundText = useCallback((sessionId: string, partId: string, text: string, messageId: string) => {
    let bgState = bgStreamRef.current.get(sessionId);
    if (!bgState) {
      bgState = { textParts: new Map(), currentMessageId: null, previousStreamsText: '' };
      bgStreamRef.current.set(sessionId, bgState);
    }
    // If messageId changed, save current stream's text before starting new stream
    if (bgState.currentMessageId !== null && bgState.currentMessageId !== messageId) {
      const currentPartIds = Array.from(bgState.textParts.keys()).sort();
      const currentText = currentPartIds
        .map(id => bgState!.textParts.get(id))
        .filter(Boolean)
        .join('\n\n');

      if (currentText) {
        bgState.previousStreamsText = bgState.previousStreamsText
          ? bgState.previousStreamsText + STREAM_SEPARATOR + currentText
          : currentText;
      }

      bgState.textParts.clear();
      bgState.currentMessageId = messageId;
    } else if (bgState.currentMessageId === null) {
      bgState.currentMessageId = messageId;
    }
    bgState.textParts.set(partId, text);
  }, []);

  return {
    saveSnapshot,
    getSnapshot,
    hasSnapshot,
    clearSnapshot,
    markIdleWhileAway,
    wasIdleWhileAway,
    clearIdleWhileAway,
    bufferBackgroundText,
  };
};
