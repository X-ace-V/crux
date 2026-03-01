// hooks/useSessionCache.ts
// Per-session state caching for instant switching between active sessions.

import { useRef, useCallback } from 'react';
import type { Message, ThinkingStep } from '../types/chat';
import type { ToolEvent, FileDiff } from '../types/cowork';

export interface SessionSnapshot {
  messages: Message[];
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  thinkingSteps: ThinkingStep[];
}

export const useSessionCache = () => {
  const cacheRef = useRef<Map<string, SessionSnapshot>>(new Map());
  // Sessions that fired session_idle while user was viewing a different session
  const idleWhileAwayRef = useRef<Set<string>>(new Set());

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
  }, []);

  const wasIdleWhileAway = useCallback((sessionId: string): boolean => {
    return idleWhileAwayRef.current.has(sessionId);
  }, []);

  const clearIdleWhileAway = useCallback((sessionId: string) => {
    idleWhileAwayRef.current.delete(sessionId);
  }, []);

  return {
    saveSnapshot,
    getSnapshot,
    hasSnapshot,
    clearSnapshot,
    markIdleWhileAway,
    wasIdleWhileAway,
    clearIdleWhileAway,
  };
};
