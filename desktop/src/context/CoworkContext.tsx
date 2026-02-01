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
import { initCoworkSession, sendAgentMessage, sendSimpleMessage } from '../api/coworkApi';
import type { ToolEvent, FileDiff } from '../types/cowork';
import type { Message, ThinkingStep } from '../types/chat';

// --- Context Types ---

interface CoworkContextType {
  // Session State
  sessionId: string | null;
  folderPath: string | null;
  folderName: string | null;
  isInitializing: boolean;
  isConnected: boolean;
  isFolderConnected: boolean;

  // Agent State
  isAgentWorking: boolean;
  streamingText: string;
  currentMessageId: string | null;

  // Tool Events & Diffs
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  thinkingSteps: ThinkingStep[];

  // Messages
  messages: Message[];
  isLoading: boolean;

  // Cowork Mode
  coworkMode: 'build' | 'plan';
  setCoworkMode: (mode: 'build' | 'plan') => void;

  // Actions
  connectFolder: (path: string, name: string) => Promise<void>;
  disconnectFolder: () => void;
  sendMessage: (text: string) => Promise<void>;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;

  // Error
  error: string | null;
  clearError: () => void;
}

const CoworkContext = createContext<CoworkContextType | null>(null);

// --- Provider ---

interface CoworkProviderProps {
  children: ReactNode;
}

export const CoworkProvider = ({ children }: CoworkProviderProps) => {
  // Session State
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Messages State
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Cowork Mode
  const [coworkMode, setCoworkMode] = useState<'build' | 'plan'>('build');

  // SSE Hook - always enabled when in cowork context
  const {
    isConnected,
    toolEvents,
    fileDiffs,
    thinkingSteps,
    streamingText,
    currentMessageId,
    isAgentWorking,
    error: sseError,
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    resetState: resetSSEState,
  } = useCoworkSSE(true);

  // Derived state
  const isFolderConnected = !!sessionId && !!folderPath;

  // Create agent message immediately when thinking steps arrive (before text streams)
  useEffect(() => {
    if (thinkingSteps.length === 0) return;
    
    setMessages((prev) => {
        const lastMsg = prev[prev.length - 1];
        
        // If last message is already a streaming agent message, update its thinking steps
        if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
        const updated = [...prev];
        updated[updated.length - 1] = {
            ...lastMsg,
            thinkingSteps: [...thinkingSteps],
            isAgentMode: true,
        };
        return updated;
        }
        
        // If last message is user message (or no messages), create new agent message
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
        
        return prev;
    });
  }, [thinkingSteps]);

  // --- Sync SSE streaming text to messages ---

  useEffect(() => {
    if (!streamingText) return;

    setMessages((prev) => {
        const lastMsg = prev[prev.length - 1];

        // If last message is already streaming agent message, update its content
        if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
        const updated = [...prev];
        updated[updated.length - 1] = {
            ...lastMsg,
            content: streamingText,
        };
        return updated;
        }

        // Fallback: create new message if none exists (shouldn't happen normally)
        return [
        ...prev,
        {
            role: 'agent',
            content: streamingText,
            isStreaming: true,
            isAgentMode: true,
        },
        ];
    });
  }, [streamingText]);

  // --- Mark message complete when agent stops working ---

  useEffect(() => {
    if (!isAgentWorking && messages.length > 0) {
        setMessages((prev) => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
            const updated = [...prev];
            updated[updated.length - 1] = {
            ...lastMsg,
            isStreaming: false,
            thinkingSteps: thinkingSteps.length > 0 ? [...thinkingSteps] : lastMsg.thinkingSteps,
            fullThinkingHistory: thinkingSteps.length > 0 ? [...thinkingSteps] : undefined,
            };
            return updated;
        }
        return prev;
        });
        setIsLoading(false);
        // Clear thinking steps for next message
        clearThinkingSteps();
    }
  }, [isAgentWorking, messages.length, thinkingSteps, clearThinkingSteps]);

  // --- Actions ---

  const connectFolder = useCallback(async (path: string, name: string) => {
    setIsInitializing(true);
    setError(null);

    try {
      const response = await initCoworkSession(path);
      
      if (response.success && response.sessionId) {
        setSessionId(response.sessionId);
        setFolderPath(path);
        setFolderName(name);
        
        // Clear previous state
        setMessages([]);
        clearToolEvents();
        clearFileDiffs();
        
        console.log('[Cowork] Folder connected:', name, 'Session:', response.sessionId);
      } else {
        throw new Error(response.error || 'Failed to initialize session');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to connect folder';
      setError(message);
      console.error('[Cowork] Connect folder error:', message);
    } finally {
      setIsInitializing(false);
    }
  }, [clearToolEvents, clearFileDiffs]);

  const disconnectFolder = useCallback(() => {
    setSessionId(null);
    setFolderPath(null);
    setFolderName(null);
    setMessages([]);
    setError(null);
    resetSSEState();
    
    console.log('[Cowork] Folder disconnected');
  }, [resetSSEState]);

  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim()) return;

    // Add user message
    const userMessage: Message = {
      role: 'user',
      content: text,
    };
    setMessages((prev) => [...prev, userMessage]);
    setIsLoading(true);
    setError(null);

    try {
      if (isFolderConnected) {
        // Use OpenCode agent
        await sendAgentMessage(text, coworkMode);
        // Response comes via SSE, not HTTP response
      } else {
        // Use simple chat
        await sendSimpleMessage(text, 'cowork-simple');
        // Response comes via SSE
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to send message';
      setError(message);
      setIsLoading(false);
      
      // Add error message
      setMessages((prev) => [
        ...prev,
        {
          role: 'agent',
          content: `Error: ${message}`,
          isStreaming: false,
        },
      ]);
    }
  }, [isFolderConnected, coworkMode]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // --- Combine errors ---
  const combinedError = error || sseError;

  // --- Context Value ---

  const value: CoworkContextType = {
    // Session State
    sessionId,
    folderPath,
    folderName,
    isInitializing,
    isConnected,
    isFolderConnected,

    // Agent State
    isAgentWorking,
    streamingText,
    currentMessageId,

    // Tool Events & Diffs
    toolEvents,
    fileDiffs,
    thinkingSteps,

    // Messages
    messages,
    isLoading,

    // Cowork Mode
    coworkMode,
    setCoworkMode,

    // Actions
    connectFolder,
    disconnectFolder,
    sendMessage,
    clearToolEvents,
    clearFileDiffs,

    // Error
    error: combinedError,
    clearError,
  };

  return (
    <CoworkContext.Provider value={value}>
      {children}
    </CoworkContext.Provider>
  );
};

// --- Hook ---

export const useCowork = (): CoworkContextType => {
  const context = useContext(CoworkContext);
  if (!context) {
    throw new Error('useCowork must be used within a CoworkProvider');
  }
  return context;
};