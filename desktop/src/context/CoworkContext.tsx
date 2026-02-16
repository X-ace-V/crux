// context/CoworkContext.tsx

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from 'react';
import { useCoworkSSE } from '../hooks/useCoworkSSE';
import {
  initCoworkSession,
  sendAgentMessage,
  sendSimpleMessage,
} from '../api/coworkApi';
import { useCoworkSession } from './coworkcontextutils/useCoworkSession';
import type { CoworkContextType } from './coworkcontextutils/coworkTypes';
import type { ChatImage } from '../types/cowork';
import type { Message, Attachment } from '../types/chat';

const CoworkContext = createContext<CoworkContextType | null>(null);

// --- Provider ---

interface CoworkProviderProps {
  children: ReactNode;
}

export const CoworkProvider = ({ children }: CoworkProviderProps) => {
  // SSE Hook
  const {
    isConnected,
    toolEvents,
    fileDiffs,
    thinkingSteps,
    streamingText,
    currentMessageId,
    isAgentWorking,
    error: sseError,
    sessionUpdates,
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    resetState: resetSSEState,
    setToolEventsState,
    setFileDiffsState,
    setThinkingStepsState,
  } = useCoworkSSE(true);

  // Session Hook (encapsulates session state, loading, URL sync, etc.)
  const session = useCoworkSession({
    sessionUpdates,
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    resetState: resetSSEState,
    setToolEventsState,
    setFileDiffsState,
    setThinkingStepsState,
  });

  // Cowork Mode
  const [coworkMode, setCoworkMode] = useState<'build' | 'plan'>('build');

  // --- Sync SSE thinking steps to messages ---
  useEffect(() => {
    if (thinkingSteps.length === 0) return;

    session.setMessages((prev) => {
      const lastMsg = prev[prev.length - 1];

      // Case 1: Update existing streaming agent message
      if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...lastMsg,
          thinkingSteps: [...thinkingSteps],
          isAgentMode: true,
        };
        return updated;
      }

      // Case 2: Last message is user - create new agent message
      if (!lastMsg || lastMsg.role === 'user') {
        return [
          ...prev,
          {
            role: 'agent',
            content: '',
            isStreaming: true,
            thinkingSteps: [...thinkingSteps],
            isAgentMode: true,
          },
        ];
      }

      // Case 3: Last message is agent but NOT streaming (completed)
      if (lastMsg.role === 'agent' && !lastMsg.isStreaming) {
        // Check if this is genuinely new thinking (not the same as what's stored)
        const existingThinkingId = lastMsg.thinkingSteps?.[0]?.id;
        const newThinkingId = thinkingSteps[0]?.id;

        if (existingThinkingId !== newThinkingId) {
          return [
            ...prev,
            {
              role: 'agent',
              content: '',
              isStreaming: true,
              thinkingSteps: [...thinkingSteps],
              isAgentMode: true,
            },
          ];
        }
      }

      return prev;
    });
  }, [thinkingSteps]);

  // --- Sync SSE streaming text to messages ---
  useEffect(() => {
    if (!streamingText) return;

    session.setMessages((prev) => {
      const lastMsg = prev[prev.length - 1];

      // Update existing streaming agent message
      if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...lastMsg,
          content: streamingText,
        };
        return updated;
      }

      // ONLY create new message if last is user (not if agent is completed!)
      if (!lastMsg || lastMsg.role === 'user') {
        return [
          ...prev,
          {
            role: 'agent',
            content: streamingText,
            isStreaming: true,
            isAgentMode: true,
          },
        ];
      }

      return prev;
    });
  }, [streamingText]);

  // --- Mark message complete when agent stops working (session.idle) ---
  useEffect(() => {
    if (isAgentWorking) return; // Only run when agent STOPS working

    session.setMessages((prev) => {
      if (prev.length === 0) return prev;

      const lastMsg = prev[prev.length - 1];
      if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...lastMsg,
          isStreaming: false,
          thinkingSteps: thinkingSteps.length > 0 ? [...thinkingSteps] : lastMsg.thinkingSteps,
          fullThinkingHistory: thinkingSteps.length > 0 ? [...thinkingSteps] : undefined,
        };
        session.setIsLoading(false);
        return updated;
      }
      return prev;
    });
  }, [isAgentWorking, thinkingSteps]);

  // --- Actions ---

  const connectFolder = useCallback(
    async (path: string, name: string) => {
      session.setIsInitializing(true);
      session.setError(null);

      try {
        let currentSessionId = session.sessionId;
        if (!currentSessionId) {
          currentSessionId = crypto.randomUUID();
          session.setSessionId(currentSessionId);
          session.lastLoadedSessionRef.current = currentSessionId;
          session.skipNextUrlEffectRef.current = true;
          session.navigate(`/cowork/${currentSessionId}`, { replace: true });
        }

        const response = await initCoworkSession(path, currentSessionId);

        if (response.success) {
          session.setOpencodeSessionId(response.opencodeSessionId || null);
          session.setFolderPath(path);
          session.setFolderName(name);
          session.setMessages([]);
          clearToolEvents();
          clearFileDiffs();

          console.log('[Cowork] Folder connected:', name, 'Session:', currentSessionId);
        } else {
          throw new Error(response.error || 'Failed to initialize session');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to connect folder';
        session.setError(message);
        console.error('[Cowork] Connect folder error:', message);
      } finally {
        session.setIsInitializing(false);
      }
    },
    [session.sessionId, session.navigate, clearToolEvents, clearFileDiffs]
  );

  const disconnectFolder = useCallback(() => {
    session.setOpencodeSessionId(null);
    session.setFolderPath(null);
    session.setFolderName(null);
    session.setError(null);
    resetSSEState();
    console.log('[Cowork] Folder disconnected');
  }, [resetSSEState]);

  const sendMessage = useCallback(
    async (text: string, images?: ChatImage[], attachments?: Attachment[], activeMcp?: string) => {
      if (!text.trim() && (!images || images.length === 0)) return;

      let currentSessionId = session.sessionId;
      if (!currentSessionId) {
        currentSessionId = crypto.randomUUID();
        session.setSessionId(currentSessionId);
        session.lastLoadedSessionRef.current = currentSessionId;
        session.skipNextUrlEffectRef.current = true; // Prevent URL effect from reloading
        session.navigate(`/cowork/${currentSessionId}`, { replace: true });
      }

      const userMessage: Message = {
        role: 'user',
        content: text,
        attachments: attachments,
      };

      // Clear previous thinking steps when starting new message
      clearThinkingSteps();

      session.setMessages((prev) => [...prev, userMessage]);
      session.setIsLoading(true);
      session.setError(null);

      try {
        if (session.isFolderConnected) {
          // Pass activeMcp as array if selected
          const activeMcps = activeMcp ? [activeMcp] : undefined;
          await sendAgentMessage(text, currentSessionId, coworkMode, 'gemini-2.5-flash', 'google', images, activeMcps);
        } else {
          await sendSimpleMessage(text, currentSessionId);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to send message';
        session.setError(message);
        session.setIsLoading(false);

        session.setMessages((prev) => [
          ...prev,
          {
            role: 'agent',
            content: `Error: ${message}`,
            isStreaming: false,
          },
        ]);
      }
    },
    [session.sessionId, session.isFolderConnected, coworkMode, session.navigate]
  );

  const clearError = useCallback(() => {
    session.setError(null);
  }, []);

  // --- Combine errors ---
  const combinedError = session.error || sseError;

  // --- Context Value ---
  const value: CoworkContextType = {
    sessionId: session.sessionId,
    opencodeSessionId: session.opencodeSessionId,
    sessionTitle: session.sessionTitle,
    folderPath: session.folderPath,
    folderName: session.folderName,
    isInitializing: session.isInitializing,
    isConnected,
    isFolderConnected: session.isFolderConnected,
    isAgentWorking,
    streamingText,
    currentMessageId,
    toolEvents,
    fileDiffs,
    thinkingSteps,
    messages: session.messages,
    isLoading: session.isLoading,
    isResuming: session.isResuming,
    coworkMode,
    setCoworkMode,
    connectFolder,
    disconnectFolder,
    sendMessage,
    clearToolEvents,
    clearFileDiffs,
    error: combinedError,
    clearError,
  };

  return <CoworkContext.Provider value={value}>{children}</CoworkContext.Provider>;
};

// --- Hook ---

export const useCowork = (): CoworkContextType => {
  const context = useContext(CoworkContext);
  if (!context) {
    throw new Error('useCowork must be used within a CoworkProvider');
  }
  return context;
};
