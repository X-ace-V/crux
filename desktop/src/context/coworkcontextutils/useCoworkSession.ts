// context/useCoworkSession.ts

import {
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  fetchSession,
  resumeSessionApi,
} from '../../api/coworkApi';
import {
  buildThinkingStepsFromReasoning,
  convertToolCallToEvent,
  convertFileDiff,
} from './coworkUtils';
import type { ToolEvent, FileDiff, StoredMessage, StoredMessagePart } from '../../types/cowork';
import type { Message, ThinkingStep } from '../../types/chat';
import type { SessionSnapshot } from '../../hooks/useSessionCache';

// --- SSE Dependencies ---
// These are the SSE hook outputs that this session hook needs
interface SSEDeps {
  sessionUpdates: { sessionId: string; title: string } | null;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;
  clearThinkingSteps: () => void;
  clearSessionUpdates: () => void;
  resetState: () => void;
  setToolEventsState: (events: ToolEvent[]) => void;
  setFileDiffsState: (diffs: FileDiff[]) => void;
  setThinkingStepsState: (steps: ThinkingStep[]) => void;
  getSelectedModel?: () => { providerId: string; modelName: string } | null;
  // Current SSE state (for snapshotting when navigating away)
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  thinkingSteps: ThinkingStep[];
  // Session cache for instant switching
  cache: {
    saveSnapshot: (sessionId: string, snapshot: SessionSnapshot) => void;
    getSnapshot: (sessionId: string) => SessionSnapshot | undefined;
    hasSnapshot: (sessionId: string) => boolean;
    wasIdleWhileAway: (sessionId: string) => boolean;
    clearIdleWhileAway: (sessionId: string) => void;
  };
}

export const useCoworkSession = (sse: SSEDeps) => {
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

  // Refs for tracking
  const lastLoadedSessionRef = useRef<string | null>(null);
  const isCurrentlyLoadingRef = useRef(false);
  const skipNextUrlEffectRef = useRef(false);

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
    sse.clearToolEvents();
    sse.clearFileDiffs();
    sse.clearThinkingSteps();
    sse.resetState();
    lastLoadedSessionRef.current = null;
  }, [sse.clearToolEvents, sse.clearFileDiffs, sse.clearThinkingSteps, sse.resetState]);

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
    // Reset ALL SSE state (including streamingText, isAgentWorking, etc.)
    // so transient state from the previous session doesn't bleed through
    sse.resetState();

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

          // Build content from ALL text parts (sorted by ULID = chronological)
          // Fallback to finalText for backwards compatibility
          let messageContent = '';
          if (msg.role === 'assistant') {
            const textParts = (msg.parts || [])
              .filter((p: StoredMessagePart) => p.type === 'text')
              .sort((a: StoredMessagePart, b: StoredMessagePart) => a.id.localeCompare(b.id))
              .map((p: StoredMessagePart) => p.text || '')
              .filter(Boolean);

            messageContent = textParts.length > 0
              ? textParts.join('\n\n')
              : (msg.finalText || msg.content || '');
          } else {
            messageContent = msg.content || '';
          }

          // Build reasoning from ALL reasoning parts (sorted by ULID = chronological)
          // Fallback to finalReasoning for backwards compatibility
          let messageReasoning = '';
          if (msg.role === 'assistant') {
            const reasoningParts = (msg.parts || [])
              .filter((p: StoredMessagePart) => p.type === 'reasoning')
              .sort((a: StoredMessagePart, b: StoredMessagePart) => a.id.localeCompare(b.id))
              .map((p: StoredMessagePart) => p.text || '')
              .filter(Boolean);

            messageReasoning = reasoningParts.length > 0
              ? reasoningParts.join('\n\n')
              : (msg.finalReasoning || (msg as any).reasoning || '');
          }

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
            isAgentMode: true, // Always agent mode - OpenCode is always running (sandbox or folder)
            thinkingSteps: thinkingSteps,
          };
        });

        setMessages(loadedMessages);

        // Set accumulated tool events and file diffs
        if (allToolEvents.length > 0) {
          sse.setToolEventsState(allToolEvents);
          console.log('[Cowork] Loaded', allToolEvents.length, 'tool events:',
            allToolEvents.map(t => `${t.tool}(${t.status})`));
        }

        if (allFileDiffs.length > 0) {
          sse.setFileDiffsState(allFileDiffs);
          console.log('[Cowork] Loaded', allFileDiffs.length, 'file diffs:',
            allFileDiffs.map(d => `${d.path} (+${d.summary.added}/-${d.summary.removed}, hunks: ${d.hunks?.length || 0})`));
        }

        lastLoadedSessionRef.current = id;
        console.log('[Cowork] Loaded session:', id, 'with', loadedMessages.length, 'messages');

        // Resume backend session (for opencode: spawns server + injects history, for simple: sets state)
        try {
          setIsResuming(true);
          const model = sse.getSelectedModel?.();
          await resumeSessionApi(
            id,
            model?.providerId || 'google',
            model?.modelName || 'gemini-2.5-flash'
          );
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
  }, [sse.resetState, sse.setToolEventsState, sse.setFileDiffsState, sse.setThinkingStepsState]);

  // --- Save snapshot of current session before leaving ---
  const saveCurrentSnapshot = useCallback(() => {
    if (sessionId && messages.length > 0) {
      sse.cache.saveSnapshot(sessionId, {
        messages,
        toolEvents: sse.toolEvents,
        fileDiffs: sse.fileDiffs,
        thinkingSteps: sse.thinkingSteps,
      });
      console.log('[Cowork] Saved snapshot for session:', sessionId, `(${messages.length} messages)`);
    }
  }, [sessionId, messages, sse.toolEvents, sse.fileDiffs, sse.thinkingSteps, sse.cache]);

  // --- Restore session from snapshot (instant, no DB fetch) ---
  const restoreFromSnapshot = useCallback((id: string, snapshot: SessionSnapshot) => {
    console.log('[Cowork] Restoring from snapshot:', id, `(${snapshot.messages.length} messages)`);

    // Reset ALL SSE transient state first (streamingText, isAgentWorking, etc.)
    sse.resetState();

    setSessionId(id);
    setMessages(snapshot.messages);
    sse.setToolEventsState(snapshot.toolEvents);
    sse.setFileDiffsState(snapshot.fileDiffs);
    sse.setThinkingStepsState(snapshot.thinkingSteps);
    lastLoadedSessionRef.current = id;

    // If this session went idle while we were away, mark last streaming message as complete
    if (sse.cache.wasIdleWhileAway(id)) {
      console.log('[Cowork] Session went idle while away, finalizing messages');
      sse.cache.clearIdleWhileAway(id);

      setMessages((prev) => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
          const updated = [...prev];
          updated[updated.length - 1] = { ...lastMsg, isStreaming: false };
          return updated;
        }
        return prev;
      });

      // Background refresh from DB to pick up any final text we missed
      fetchSession(id).then((session) => {
        if (!session) return;
        // Only update if we're still viewing this session
        if (lastLoadedSessionRef.current !== id) return;

        const lastDbMsg = session.messages[session.messages.length - 1];
        if (lastDbMsg && lastDbMsg.role === 'assistant') {
          const textParts = (lastDbMsg.parts || [])
            .filter((p: StoredMessagePart) => p.type === 'text')
            .sort((a: StoredMessagePart, b: StoredMessagePart) => a.id.localeCompare(b.id))
            .map((p: StoredMessagePart) => p.text || '')
            .filter(Boolean);

          const finalContent = textParts.length > 0
            ? textParts.join('\n\n')
            : (lastDbMsg.finalText || lastDbMsg.content || '');

          if (finalContent) {
            setMessages((prev) => {
              const lastMsg = prev[prev.length - 1];
              if (lastMsg && lastMsg.role === 'agent' && lastMsg.content !== finalContent) {
                const updated = [...prev];
                updated[updated.length - 1] = { ...lastMsg, content: finalContent, isStreaming: false };
                return updated;
              }
              return prev;
            });
          }
        }
      }).catch((err) => {
        console.warn('[Cowork] Background refresh failed:', err);
      });
    }
  }, [sse.resetState, sse.setToolEventsState, sse.setFileDiffsState, sse.setThinkingStepsState, sse.cache]);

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
        // Save snapshot of current session before switching
        saveCurrentSnapshot();

        // Check if target session has a cached snapshot
        const snapshot = sse.cache.getSnapshot(urlSessionId);
        if (snapshot) {
          // Instant restore from cache — no DB fetch, no skeleton
          restoreFromSnapshot(urlSessionId, snapshot);
        } else {
          // No cache — load from DB (show skeleton)
          loadSession(urlSessionId);
        }
      }
    } else {
      // No session ID in URL (/cowork) - save snapshot and reset
      saveCurrentSnapshot();
      if (lastLoadedSessionRef.current !== null || messages.length > 0) {
        resetAllState();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSessionId, location.pathname]); // Include location.pathname to catch all navigation

  // --- Handle session title updates from SSE ---
  useEffect(() => {
    if (sse.sessionUpdates && sse.sessionUpdates.sessionId === sessionId) {
      setSessionTitle(sse.sessionUpdates.title);
      sse.clearSessionUpdates();
      window.dispatchEvent(new CustomEvent('session-title-updated'));
    }
  }, [sse.sessionUpdates, sessionId, sse.clearSessionUpdates]);

  // --- Listen for "New Chat" click when already at /cowork ---
  useEffect(() => {
    const handleNewChat = () => {
      console.log('[Cowork] New chat event received');
      resetAllState();
    };

    window.addEventListener('cowork-new-chat', handleNewChat);
    return () => window.removeEventListener('cowork-new-chat', handleNewChat);
  }, [resetAllState]);

  return {
    // Session state
    sessionId,
    setSessionId,
    opencodeSessionId,
    setOpencodeSessionId,
    sessionTitle,
    folderPath,
    setFolderPath,
    folderName,
    setFolderName,
    isInitializing,
    setIsInitializing,
    isFolderConnected,

    // Messages state
    messages,
    setMessages,
    isLoading,
    setIsLoading,
    isResuming,

    // Error state
    error,
    setError,

    // Refs
    lastLoadedSessionRef,
    skipNextUrlEffectRef,

    // Actions
    resetAllState,

    // Router
    navigate,
  };
};
