// context/useCoworkSession.ts

import {
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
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
import type { Message, ThinkingStep, McpAppData } from '../../types/chat';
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
  /** Immediately update SSE session filter ref (synchronous, bypasses React state) */
  setActiveSessionIdImmediate: (id: string | null) => void;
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
  // Injected route params (decoupled from react-router)
  urlSessionId?: string;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  locationPathname: string;
  isOverlayMode: boolean;
}

export const useCoworkSession = (sse: SSEDeps) => {
  // Injected route params (decoupled from react-router)
  const { urlSessionId, navigate, locationPathname, isOverlayMode } = sse;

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
    sse.setActiveSessionIdImmediate(null);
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
  }, [sse.clearToolEvents, sse.clearFileDiffs, sse.clearThinkingSteps, sse.resetState, sse.setActiveSessionIdImmediate]);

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

    // Immediately update SSE filter BEFORE resetting state, so any in-flight
    // events from the old session are rejected synchronously.
    sse.setActiveSessionIdImmediate(id);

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

        // Dispatch title event so tabs update atomically (sessionId + title paired)
        if (session.title) {
          window.dispatchEvent(new CustomEvent('session-title-updated', {
            detail: { sessionId: id, title: session.title },
          }));
        }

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
          // Group text parts that are separated by non-text parts (tool, reasoning)
          // and join groups with a visual separator (---) to distinguish agent streams
          let messageContent = '';
          if (msg.role === 'assistant') {
            const allParts = (msg.parts || [])
              .sort((a: StoredMessagePart, b: StoredMessagePart) => a.id.localeCompare(b.id));

            // Walk through all parts in order, grouping consecutive text parts
            const textGroups: string[][] = [];
            let currentGroup: string[] = [];
            let lastWasText = false;

            for (const part of allParts) {
              if (part.type === 'text' && part.text) {
                currentGroup.push(part.text);
                lastWasText = true;
              } else {
                // Non-text part encountered — if we had text, close the group
                if (lastWasText && currentGroup.length > 0) {
                  textGroups.push(currentGroup);
                  currentGroup = [];
                }
                lastWasText = false;
              }
            }
            // Don't forget the last group
            if (currentGroup.length > 0) {
              textGroups.push(currentGroup);
            }

            if (textGroups.length > 0) {
              // Join parts within each group with \n\n, and groups with --- separator
              messageContent = textGroups
                .map(group => group.join('\n\n'))
                .join('\n\n---\n\n');
            } else {
              messageContent = msg.finalText || msg.content || '';
            }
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

          // Extract MCP App data from tool parts
          let mcpApps: McpAppData[] | undefined;
          if (msg.role === 'assistant' && msg.parts) {
            const mcpAppParts = msg.parts.filter(
              (p: StoredMessagePart) => p.type === 'tool' && p.displayType === 'mcp_app'
            );
            if (mcpAppParts.length > 0) {
              mcpApps = mcpAppParts.map((p: StoredMessagePart) => ({
                id: p.id,
                appType: (p as any).parsedData?.appType || 'excalidraw',
                elements: (p as any).parsedData?.elements || '',
                toolName: p.tool || '',
                textContent: (p as any).parsedData?.textContent || '',
                // Canva-specific
                designId: (p as any).parsedData?.designId || '',
                title: (p as any).parsedData?.title || '',
                editUrl: (p as any).parsedData?.editUrl || '',
                viewUrl: (p as any).parsedData?.viewUrl || '',
                thumbnailUrl: (p as any).parsedData?.thumbnailUrl || '',
                candidates: (p as any).parsedData?.candidates || undefined,
                // Stitch-specific
                imageUrl: (p as any).parsedData?.imageUrl || '',
                screens: (p as any).parsedData?.screens || undefined,
                code: (p as any).parsedData?.code || '',
              }));
            }
          }

          return {
            role: msg.role === 'assistant' ? 'agent' : 'user',
            content: messageContent,
            isStreaming: false,
            isAgentMode: true, // Always agent mode - OpenCode is always running (sandbox or folder)
            thinkingSteps: thinkingSteps,
            mcpApps,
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

  // --- Silent session refresh (no skeleton, no message clearing) ---
  // Used after restoring from snapshot when a session went idle while away.
  // Updates tool events, diffs, thinking steps from DB without disrupting the UI.
  const loadSessionSilent = useCallback(async (id: string) => {
    try {
      const session = await fetchSession(id);
      if (!session) return;

      // Re-extract tool events and file diffs from the full session data
      const allToolEvents: ToolEvent[] = [];
      const allFileDiffs: FileDiff[] = [];

      for (const msg of session.messages) {
        if (msg.role !== 'assistant') continue;

        if (msg.toolCalls?.length) {
          allToolEvents.push(...msg.toolCalls.map((tc: any) => convertToolCallToEvent(tc, msg.id)));
        }
        if (msg.fileDiffs?.length) {
          allFileDiffs.push(...msg.fileDiffs.map(convertFileDiff));
        }
        if (msg.parts?.length) {
          for (const p of msg.parts) {
            if (p.type === 'tool' && !allToolEvents.find((t: ToolEvent) => t.id === p.id)) {
              allToolEvents.push(convertToolCallToEvent({
                id: p.id, tool: p.tool, status: p.status,
                displayType: p.displayType, title: p.title,
                input: p.input, output: p.output,
                parsedData: (p as any).parsedData, timestamp: p.timestamp,
              }, msg.id));
            }
            if (p.type === 'file_diff' && !allFileDiffs.find((d: FileDiff) => d.path === p.path)) {
              allFileDiffs.push(convertFileDiff({
                id: p.id, path: p.path, operation: p.operation,
                summary: p.summary, hunks: p.hunks, raw: p.raw,
                timestamp: p.timestamp,
              }));
            }
          }
        }
      }

      if (allToolEvents.length > 0) sse.setToolEventsState(allToolEvents);
      if (allFileDiffs.length > 0) sse.setFileDiffsState(allFileDiffs);

      // Also update session metadata
      setSessionTitle(session.title);
      setFolderPath(session.folderPath);
      if (session.folderPath) {
        setFolderName(session.folderPath.split(/[/\\]/).pop() || session.folderPath);
      }

      // Dispatch title event so the tab updates atomically
      if (session.title) {
        window.dispatchEvent(new CustomEvent('session-title-updated', {
          detail: { sessionId: id, title: session.title },
        }));
      }

      console.log('[Cowork] Silent refresh complete for:', id);
    } catch (err) {
      console.error('[Cowork] Silent refresh failed:', err);
    }
  }, [sse.setToolEventsState, sse.setFileDiffsState]);

  // --- Restore session from snapshot (instant, no DB fetch) ---
  const restoreFromSnapshot = useCallback((id: string, snapshot: SessionSnapshot) => {
    console.log('[Cowork] Restoring from snapshot:', id, `(${snapshot.messages.length} messages)`);

    // Immediately update SSE filter BEFORE resetting state
    sse.setActiveSessionIdImmediate(id);

    // Reset ALL SSE transient state first (streamingText, isAgentWorking, etc.)
    sse.resetState();

    setSessionId(id);
    setMessages(snapshot.messages);
    // Snapshot sessions are not loading — clear any stale loading state
    setIsLoading(false);
    sse.setToolEventsState(snapshot.toolEvents);
    sse.setFileDiffsState(snapshot.fileDiffs);
    sse.setThinkingStepsState(snapshot.thinkingSteps);
    lastLoadedSessionRef.current = id;
  }, [sse.resetState, sse.setToolEventsState, sse.setFileDiffsState, sse.setThinkingStepsState]);

  // --- MAIN URL SYNC EFFECT ---
  // This is the ONLY effect that should react to URL changes
  // In overlay mode, skip URL sync entirely (no router navigation)
  useEffect(() => {
    if (isOverlayMode) return;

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

        // Always try snapshot first for instant display (no skeleton)
        const wasIdle = sse.cache.wasIdleWhileAway(urlSessionId);
        if (wasIdle) {
          sse.cache.clearIdleWhileAway(urlSessionId);
        }

        const snapshot = sse.cache.getSnapshot(urlSessionId);
        if (snapshot) {
          // Instant restore from cache — no DB fetch, no skeleton
          restoreFromSnapshot(urlSessionId, snapshot);
          // If session went idle while away, silently refresh in background
          // to pick up complete tool events, diffs, thinking steps
          if (wasIdle) {
            console.log('[Cowork] Session went idle while away — silent background refresh:', urlSessionId);
            loadSessionSilent(urlSessionId);
          }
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
  }, [urlSessionId, locationPathname, isOverlayMode]); // Include locationPathname to catch all navigation

  // --- Handle session title updates from SSE ---
  // Process ALL title updates (not just active session) so tabs and sidebar stay in sync
  useEffect(() => {
    if (sse.sessionUpdates) {
      const { sessionId: updatedSessionId, title } = sse.sessionUpdates;

      // Dispatch event with detail so sidebar and tabs can update incrementally
      window.dispatchEvent(new CustomEvent('session-title-updated', {
        detail: { sessionId: updatedSessionId, title },
      }));

      // Update local state only for the active session
      if (updatedSessionId === sessionId) {
        setSessionTitle(title);
      }

      sse.clearSessionUpdates();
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
    loadSession,

    // Router
    navigate,
  };
};
