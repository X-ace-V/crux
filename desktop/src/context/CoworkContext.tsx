// context/CoworkContext.tsx

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useCoworkSSE } from '../hooks/useCoworkSSE';
import {
  initCoworkSession,
  sendAgentMessage,
  sendSimpleMessage,
  fetchSession,
  resumeSessionApi,
} from '../api/coworkApi';
import type { ToolEvent, FileDiff, StoredMessage, StoredMessagePart, ToolStatus, DisplayType, ChatImage, DiffHunk } from '../types/cowork';
import type { Message, ThinkingStep, Attachment } from '../types/chat';

// --- Context Types ---

interface CoworkContextType {
  // Session State
  sessionId: string | null;
  opencodeSessionId: string | null;
  sessionTitle: string | null;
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
  isResuming: boolean;

  // Cowork Mode
  coworkMode: 'build' | 'plan';
  setCoworkMode: (mode: 'build' | 'plan') => void;

  // Actions
  connectFolder: (path: string, name: string) => Promise<void>;
  disconnectFolder: () => void;
  sendMessage: (text: string, images?: ChatImage[], attachments?: Attachment[]) => Promise<void>;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;

  // Error
  error: string | null;
  clearError: () => void;
}

//  Parse raw diff string into hunks (for DB retrieval
const parseDiffToHunks = (diffString: string | undefined): DiffHunk[] => {
  if (!diffString) return [];

  const lines = diffString.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHunk: DiffHunk | null = null;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -(\d+),?\d* \+(\d+),?\d* @@/);

    if (hunkMatch) {
      if (currentHunk) {
        hunks.push(currentHunk);
      }
      currentHunk = {
        oldStart: parseInt(hunkMatch[1], 10),
        newStart: parseInt(hunkMatch[2], 10),
        lines: [],
      };
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'added', content: line.slice(1) });
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'removed', content: line.slice(1) });
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', content: line.slice(1) });
    }
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  return hunks;
};

// Build thinking steps from reasoning text (one step per header)
const buildThinkingStepsFromReasoning = (messageId: string, text: string): ThinkingStep[] => {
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
      id: `loaded-reasoning-${messageId}-0`,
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
    const startPos = currentHeader.index + currentHeader.title.length + 4;
    const endPos = nextHeader ? nextHeader.index : text.length;
    const content = text.slice(startPos, endPos).trim();

    steps.push({
      id: `loaded-reasoning-${messageId}-${i}`,
      title: currentHeader.title,
      subEvents: content ? [{ type: 'status', text: content }] : [],
      isCoworkMode: true,
    });
  }

  return steps;
};

// Convert stored tool call to ToolEven
const convertToolCallToEvent = (tc: any, messageId: string): ToolEvent => {
  // Use parsedData for the `data` field if available
  // parsedData contains the properly formatted display data
  let toolData: Record<string, any> = {};

  if (tc.parsedData && Object.keys(tc.parsedData).length > 0) {
    // Use parsedData (already parsed by toolParser.ts)
    toolData = tc.parsedData;
  } else {
    // Fallback: combine input and output
    toolData = {
      ...tc.input,
      ...tc.output,
    };
  }

  return {
    id: tc.id,
    messageId: messageId,
    tool: tc.tool,
    status: (tc.status || 'completed') as ToolStatus,
    displayType: (tc.displayType || 'default') as DisplayType,
    title: tc.title,
    data: toolData,
    timestamp: tc.timestamp || Date.now(),
  };
};

//  Convert stored file diff with hunk re-parsing
const convertFileDiff = (diff: any): FileDiff => {

  // Re-parse hunks from raw if hunks are empty

  let hunks = diff.hunks || [];
  
  if ((!hunks || hunks.length === 0) && diff.raw) {
    console.log('[Cowork] Re-parsing hunks from raw for:', diff.path);
    hunks = parseDiffToHunks(diff.raw);
  }

  return {
    id: diff.id,
    path: diff.path,
    operation: diff.operation || 'modified',
    summary: diff.summary || { added: 0, removed: 0 },
    hunks: hunks,
    raw: diff.raw,
    timestamp: diff.timestamp || Date.now(),
  };
};

const CoworkContext = createContext<CoworkContextType | null>(null);

// --- Provider ---

interface CoworkProviderProps {
  children: ReactNode;
}

export const CoworkProvider = ({ children }: CoworkProviderProps) => {
  // Router hooks
  const { sessionId: urlSessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  // Session State
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [opencodeSessionId, setOpencodeSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Messages State
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isResuming, setIsResuming] = useState(false);

  // Cowork Mode
  const [coworkMode, setCoworkMode] = useState<'build' | 'plan'>('build');

  // Refs for tracking
  const lastLoadedSessionRef = useRef<string | null>(null);
  const isCurrentlyLoadingRef = useRef(false);
  const skipNextUrlEffectRef = useRef(false);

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

  // Derived state
  const isFolderConnected = !!sessionId && !!folderPath;

  // --- Reset all state helper ---
  const resetAllState = useCallback(() => {
    console.log('[Cowork] Resetting all state');
    setSessionId(null);
    setOpencodeSessionId(null);
    setSessionTitle(null);
    setFolderPath(null);
    setFolderName(null);
    setMessages([]);
    setError(null);
    setIsLoading(false);
    clearToolEvents();
    clearFileDiffs();
    clearThinkingSteps();
    resetSSEState();
    lastLoadedSessionRef.current = null;
  }, [clearToolEvents, clearFileDiffs, clearThinkingSteps, resetSSEState]);

  // --- Load session from API ---
  const loadSession = useCallback(async (id: string) => {
    // Prevent duplicate loads
    if (isCurrentlyLoadingRef.current) {
      console.log('[Cowork] Already loading, skipping');
      return;
    }
    
    if (lastLoadedSessionRef.current === id) {
      console.log('[Cowork] Session already loaded:', id);
      return;
    }

    console.log('[Cowork] Loading session:', id);
    isCurrentlyLoadingRef.current = true;
    setIsLoading(true);
    setMessages([]);
    clearToolEvents();
    clearFileDiffs();
    clearThinkingSteps();

    try {
      const session = await fetchSession(id);

      if (session) {
        setSessionId(id);
        setSessionTitle(session.title);
        setFolderPath(session.folderPath);
        setOpencodeSessionId(session.opencodeSessionId);

        if (session.folderPath) {
          const name = session.folderPath.split(/[/\\]/).pop() || session.folderPath;
          setFolderName(name);
        } else {
          setFolderName(null);
        }

        // Collect all tool events and file diffs from messages
        const allToolEvents: ToolEvent[] = [];
        const allFileDiffs: FileDiff[] = [];

        const loadedMessages: Message[] = session.messages.map((msg: StoredMessage) => {
          // For assistant messages, extract tools, diffs, reasoning
          if (msg.role === 'assistant') {
            // Convert tool calls with proper parsedData mapping
            if (msg.toolCalls && msg.toolCalls.length > 0) {
              const toolEventsFromMsg = msg.toolCalls.map((tc) => 
                convertToolCallToEvent(tc, msg.id)
              );
              allToolEvents.push(...toolEventsFromMsg);
              console.log(`[Cowork] Converted ${toolEventsFromMsg.length} tool calls for message ${msg.id}`);
            }

            // Also check parts array for tool parts (fallback)
            if (msg.parts && msg.parts.length > 0) {
              const toolPartsFromMsg = msg.parts
                .filter((p: StoredMessagePart) => p.type === 'tool')
                .map((p: StoredMessagePart) => convertToolCallToEvent({
                  id: p.id,
                  tool: p.tool,
                  status: p.status,
                  displayType: p.displayType,
                  title: p.title,
                  input: p.input,
                  output: p.output,
                  parsedData: (p as any).parsedData,
                  timestamp: p.timestamp,
                }, msg.id));
              
              // Add only if not already in allToolEvents (avoid duplicates)
              for (const toolEvent of toolPartsFromMsg) {
                if (!allToolEvents.find(t => t.id === toolEvent.id)) {
                  allToolEvents.push(toolEvent);
                }
              }
            }

            // Convert file diffs with hunk re-parsing
            if (msg.fileDiffs && msg.fileDiffs.length > 0) {
              const convertedDiffs = msg.fileDiffs.map(convertFileDiff);
              allFileDiffs.push(...convertedDiffs);
              console.log(`[Cowork] Converted ${convertedDiffs.length} file diffs for message ${msg.id}`);
            }

            // Also check parts array for file_diff parts (fallback)
            if (msg.parts && msg.parts.length > 0) {
              const diffPartsFromMsg = msg.parts
                .filter((p: StoredMessagePart) => p.type === 'file_diff')
                .map((p: StoredMessagePart) => convertFileDiff({
                  id: p.id,
                  path: p.path,
                  operation: p.operation,
                  summary: p.summary,
                  hunks: p.hunks,
                  raw: p.raw,
                  timestamp: p.timestamp,
                }));
              
              // Add only if not already in allFileDiffs (avoid duplicates by path)
              for (const diff of diffPartsFromMsg) {
                if (!allFileDiffs.find(d => d.path === diff.path)) {
                  allFileDiffs.push(diff);
                }
              }

              // Extract diffs from tool parts with displayType === 'diff'
              const toolDiffParts = msg.parts.filter(
                (p: StoredMessagePart) => p.type === 'tool' && p.displayType === 'diff'
              );

              for (const p of toolDiffParts) {
                const parsedData = (p as any).parsedData || {};
                const input = (p as any).input || {};
                
                const filePath = parsedData.filePath || input.filePath || p.title;
                const rawDiff = parsedData.diff || '';
                
                if (!filePath || !rawDiff) continue;
                
                // Skip if we already have a diff for this path
                if (allFileDiffs.find(d => d.path === filePath)) continue;

                const fileDiff = convertFileDiff({
                  id: p.id,
                  path: filePath,
                  operation: 'modified',
                  summary: {
                    added: parsedData.additions || parsedData.filediff?.additions || 0,
                    removed: parsedData.deletions || parsedData.filediff?.deletions || 0,
                  },
                  hunks: [],
                  raw: rawDiff,
                  timestamp: p.timestamp,
                });

                allFileDiffs.push(fileDiff);
                console.log(`[Cowork] Extracted diff from tool part for: ${filePath}`);
              }
            }
          }

          // Get content - support both old (content) and new (finalText) schema
          const messageContent = msg.role === 'assistant' 
            ? (msg.finalText || msg.content || '')
            : (msg.content || '');

          // Get reasoning - support both old (reasoning) and new (finalReasoning) schema
          const messageReasoning = msg.finalReasoning || (msg as any).reasoning;

          // Parse reasoning with proper header detection (one step per header)
          let thinkingSteps: ThinkingStep[] | undefined = undefined;
          
          if (messageReasoning) {
            const steps = buildThinkingStepsFromReasoning(msg.id, messageReasoning);
            if (steps.length > 0) {
              thinkingSteps = steps;
            }
          }

          return {
            role: msg.role === 'assistant' ? 'agent' : 'user',
            content: messageContent,
            isStreaming: false,
            isAgentMode: session.mode === 'opencode',
            thinkingSteps: thinkingSteps,
          };
        });

        setMessages(loadedMessages);
        
        // Set accumulated tool events and file diffs
        if (allToolEvents.length > 0) {
          setToolEventsState(allToolEvents);
          console.log('[Cowork] Loaded', allToolEvents.length, 'tool events:', 
            allToolEvents.map(t => `${t.tool}(${t.status})`));
        }
        
        if (allFileDiffs.length > 0) {
          setFileDiffsState(allFileDiffs);
          console.log('[Cowork] Loaded', allFileDiffs.length, 'file diffs:',
            allFileDiffs.map(d => `${d.path} (+${d.summary.added}/-${d.summary.removed}, hunks: ${d.hunks?.length || 0})`));
        }

        lastLoadedSessionRef.current = id;
        console.log('[Cowork] Loaded session:', id, 'with', loadedMessages.length, 'messages');

        // Resume backend session (for opencode: spawns server + injects history, for simple: sets state)
        try {
          setIsResuming(true);
          await resumeSessionApi(id);
          console.log('[Cowork] Backend session resumed for:', id);
        } catch (resumeErr) {
          console.error('[Cowork] Failed to resume backend session:', resumeErr);
        } finally {
          setIsResuming(false);
        }
      } else {
        console.log('[Cowork] Session not found:', id);
        setMessages([]);
      }
    } catch (err) {
      console.error('[Cowork] Error loading session:', err);
      setError(err instanceof Error ? err.message : 'Failed to load session');
      setMessages([]);
    } finally {
      setIsLoading(false);
      isCurrentlyLoadingRef.current = false;
    }
  }, [clearToolEvents, clearFileDiffs, clearThinkingSteps, setToolEventsState, setFileDiffsState, setThinkingStepsState]);

  // --- MAIN URL SYNC EFFECT ---
  // This is the ONLY effect that should react to URL changes
  useEffect(() => {
    // Skip if we just created a session (prevents reload after sendMessage creates one)
    if (skipNextUrlEffectRef.current) {
      skipNextUrlEffectRef.current = false;
      console.log('[Cowork] Skipping URL effect (just created session)');
      return;
    }

    console.log('[Cowork] URL effect running. urlSessionId:', urlSessionId, 'current sessionId:', sessionId);

    if (urlSessionId) {
      // We have a session ID in URL - load it if different
      if (urlSessionId !== lastLoadedSessionRef.current) {
        loadSession(urlSessionId);
      }
    } else {
      // No session ID in URL (/cowork) - reset to fresh state
      if (lastLoadedSessionRef.current !== null || messages.length > 0) {
        resetAllState();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSessionId, location.pathname]); // Include location.pathname to catch all navigation

  // --- Handle session title updates from SSE ---
  useEffect(() => {
    if (sessionUpdates && sessionUpdates.sessionId === sessionId) {
      setSessionTitle(sessionUpdates.title);
      clearSessionUpdates();
      window.dispatchEvent(new CustomEvent('session-title-updated'));
    }
  }, [sessionUpdates, sessionId, clearSessionUpdates]);

  // --- Sync SSE thinking steps to messages ---
  useEffect(() => {
    if (thinkingSteps.length === 0) return;

    setMessages((prev) => {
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

    setMessages((prev) => {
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
    
    setMessages((prev) => {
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
        setIsLoading(false);
        return updated;
      }
      return prev;
    });
  }, [isAgentWorking, thinkingSteps]);

  // --- Listen for "New Chat" click when already at /cowork ---
  useEffect(() => {
    const handleNewChat = () => {
      console.log('[Cowork] New chat event received');
      resetAllState();
    };

    window.addEventListener('cowork-new-chat', handleNewChat);
    return () => window.removeEventListener('cowork-new-chat', handleNewChat);
  }, [resetAllState]);

  // --- Actions ---

  const connectFolder = useCallback(
    async (path: string, name: string) => {
      setIsInitializing(true);
      setError(null);

      try {
        let currentSessionId = sessionId;
        if (!currentSessionId) {
          currentSessionId = crypto.randomUUID();
          setSessionId(currentSessionId);
          lastLoadedSessionRef.current = currentSessionId;
          skipNextUrlEffectRef.current = true;
          navigate(`/cowork/${currentSessionId}`, { replace: true });
        }

        const response = await initCoworkSession(path, currentSessionId);

        if (response.success) {
          setOpencodeSessionId(response.opencodeSessionId || null);
          setFolderPath(path);
          setFolderName(name);
          setMessages([]);
          clearToolEvents();
          clearFileDiffs();

          console.log('[Cowork] Folder connected:', name, 'Session:', currentSessionId);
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
    },
    [sessionId, navigate, clearToolEvents, clearFileDiffs]
  );

  const disconnectFolder = useCallback(() => {
    setOpencodeSessionId(null);
    setFolderPath(null);
    setFolderName(null);
    setError(null);
    resetSSEState();
    console.log('[Cowork] Folder disconnected');
  }, [resetSSEState]);

  const sendMessage = useCallback(
    async (text: string, images?: ChatImage[], attachments?: Attachment[]) => {
      if (!text.trim() && (!images || images.length === 0)) return;

      let currentSessionId = sessionId;
      if (!currentSessionId) {
        currentSessionId = crypto.randomUUID();
        setSessionId(currentSessionId);
        lastLoadedSessionRef.current = currentSessionId;
        skipNextUrlEffectRef.current = true; // Prevent URL effect from reloading
        navigate(`/cowork/${currentSessionId}`, { replace: true });
      }

      const userMessage: Message = {
        role: 'user',
        content: text,
        attachments: attachments,
      };

      // Clear previous thinking steps when starting new message
      clearThinkingSteps();

      setMessages((prev) => [...prev, userMessage]);
      setIsLoading(true);
      setError(null);

      try {
        if (isFolderConnected) {
          await sendAgentMessage(text, currentSessionId, coworkMode, 'gemini-2.5-flash', 'google', images);
        } else {
          await sendSimpleMessage(text, currentSessionId);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to send message';
        setError(message);
        setIsLoading(false);

        setMessages((prev) => [
          ...prev,
          {
            role: 'agent',
            content: `Error: ${message}`,
            isStreaming: false,
          },
        ]);
      }
    },
    [sessionId, isFolderConnected, coworkMode, navigate]
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // --- Combine errors ---
  const combinedError = error || sseError;

  // --- Context Value ---
  const value: CoworkContextType = {
    sessionId,
    opencodeSessionId,
    sessionTitle,
    folderPath,
    folderName,
    isInitializing,
    isConnected,
    isFolderConnected,
    isAgentWorking,
    streamingText,
    currentMessageId,
    toolEvents,
    fileDiffs,
    thinkingSteps,
    messages,
    isLoading,
    isResuming,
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