/**
 * Session lifecycle hook — handles creating, loading, resuming, and URL-syncing
 * chat sessions. Extracted from CoworkContext to keep the provider manageable.
 */

import {
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  fetchSession,
  resumeSessionApi,
  getUploadedImageUrl,
} from '../../api/coworkApi';
import {
  buildThinkingStepsFromReasoning,
  buildInlineBlocksFromParts,
  convertToolCallToEvent,
  convertFileDiff,
} from './coworkUtils';
import type { ToolEvent, FileDiff, StoredMessage, StoredMessagePart } from '../../types/cowork';
import type { Message, ThinkingStep, McpAppData, Attachment } from '../../types/chat';
import { sanitizePendingMcpAppsInMessages, type SessionStore } from '../../hooks/useSessionStore';

// SSE hook outputs that this session hook depends on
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
  setSelectedModel?: (model: { providerId: string; modelName: string } | null) => void;
  // Session store for per-session live state
  store: SessionStore;
  // Injected route params (decoupled from react-router)
  urlSessionId?: string;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  locationPathname: string;
  isOverlayMode: boolean;
}

export const useCoworkSession = (sse: SSEDeps) => {
  const { urlSessionId, navigate, locationPathname, isOverlayMode } = sse;

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isResuming, setIsResuming] = useState(false);

  const lastLoadedSessionRef = useRef<string | null>(null);
  const isCurrentlyLoadingRef = useRef(false);
  const skipNextUrlEffectRef = useRef(false);

  const isFolderConnected = !!sessionId && !!folderPath;

  /** Wipe all session state — used when starting fresh or navigating to /. */
  const resetAllState = useCallback(() => {
    console.log('[Cowork] Resetting all state');
    setSessionId(null);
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

  /** Load a session from the DB — fetches messages, tool events, diffs, then resumes the backend. */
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

    // Immediately update active session ref so SSE events route correctly
    sse.store.setActiveSessionId(id);

    setError(null);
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
          let messageContent = '';
          if (msg.role === 'assistant') {
            const allParts = (msg.parts || [])
              .sort((a: StoredMessagePart, b: StoredMessagePart) => a.id.localeCompare(b.id));

            const textGroups: string[][] = [];
            let currentGroup: string[] = [];
            let lastWasText = false;

            for (const part of allParts) {
              if (part.type === 'text' && part.text) {
                currentGroup.push(part.text);
                lastWasText = true;
              } else {
                if (lastWasText && currentGroup.length > 0) {
                  textGroups.push(currentGroup);
                  currentGroup = [];
                }
                lastWasText = false;
              }
            }
            if (currentGroup.length > 0) {
              textGroups.push(currentGroup);
            }

            if (textGroups.length > 0) {
              messageContent = textGroups
                .map(group => group.join('\n\n'))
                .join('\n\n---\n\n');
            } else {
              messageContent = msg.finalText || msg.content || '';
            }
          } else {
            messageContent = msg.content || '';
          }

          // Build reasoning from ALL reasoning parts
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
              const rawApps = mcpAppParts.map((p: StoredMessagePart) => {
                const pd = (p as any).parsedData || {};
                return {
                  // Spread all parsedData fields so new app types (Remotion, etc.)
                  // persist automatically without needing manual field additions.
                  ...pd,
                  // Override fields that need special handling / defaults
                  id: p.id,
                  appType: pd.appType || 'excalidraw',
                  elements: pd.elements || '',
                  toolName: p.tool || '',
                  // Image generation fields use different key names in parsedData vs McpAppData
                  imagePrompt: pd.prompt || pd.imagePrompt || '',
                  imageMimeType: pd.mimeType || pd.imageMimeType || '',
                  imageAspectRatio: pd.aspectRatio || pd.imageAspectRatio || '1:1',
                  imageResponseText: pd.responseText || pd.imageResponseText || '',
                  imageError: pd.error || pd.imageError || '',
                  imageWarning: pd.warning || pd.imageWarning || '',
                  imageSuccess: pd.success ?? pd.imageSuccess ?? undefined,
                  toolStatus: p.status || 'completed',
                } as McpAppData;
              });

              // Remotion: merge files across all parts (mirrors live syncMcpAppEventsToMessages)
              const remotionApps = rawApps.filter(a => a.appType === 'remotion');
              const otherApps = rawApps.filter(a => a.appType !== 'remotion');

              if (remotionApps.length > 0) {
                const mergedFiles: Record<string, string> = {};
                for (const app of remotionApps) {
                  if (app.files && typeof app.files === 'object') {
                    Object.assign(mergedFiles, app.files);
                  }
                }
                const successApps = remotionApps.filter(a => a.renderStatus !== 'error');
                const latest = successApps.length > 0
                  ? successApps[successApps.length - 1]
                  : remotionApps[remotionApps.length - 1];
                let bestDuration = 0, bestFps = 0, bestWidth = 0, bestHeight = 0;
                for (const app of remotionApps) {
                  if ((app.durationInFrames || 0) > bestDuration) bestDuration = app.durationInFrames || 0;
                  if ((app.fps || 0) > bestFps) bestFps = app.fps || 0;
                  if ((app.width || 0) > bestWidth) bestWidth = app.width || 0;
                  if ((app.height || 0) > bestHeight) bestHeight = app.height || 0;
                }
                otherApps.push({
                  ...latest,
                  files: Object.keys(mergedFiles).length > 0 ? mergedFiles : undefined,
                  sourceCode: Object.keys(mergedFiles).length > 0
                    ? Object.values(mergedFiles).join('\n\n')
                    : latest.sourceCode,
                  durationInFrames: bestDuration || latest.durationInFrames,
                  fps: bestFps || latest.fps,
                  width: bestWidth || latest.width,
                  height: bestHeight || latest.height,
                });
              }

              // Deduplicate remaining: keep the latest (last) entry per dedup key
              const seen = new Map<string, McpAppData>();
              for (const app of otherApps) {
                const key = app.appType === 'generative_ui' ? `gen-ui-${app.markerId || app.id}`
                  : app.appType === 'web_search' ? `web-search-${app.query || app.id}`
                  : app.appType === 'image_gen' ? `img-${app.imageId || app.id}`
                  : (app.imageUrl || app.thumbnailUrl || app.elements || app.id);
                seen.set(key, app);
              }
              mcpApps = Array.from(seen.values());
            }
          }

          // Build inline blocks from all parts for chronological rendering
          let inlineBlocks: import('../../types/chat').InlineBlock[] | undefined;
          if (msg.role === 'assistant' && msg.parts && msg.parts.length > 0) {
            const built = buildInlineBlocksFromParts(msg.id, msg.parts);
            if (built.length > 0) {
              inlineBlocks = built;
            }
          }

          // Reconstruct attachments from image IDs for user messages
          // Handles both old format (string[]) and new format ({id, name}[])
          let attachments: Attachment[] | undefined;
          if (msg.role === 'user' && msg.images && msg.images.length > 0) {
            attachments = msg.images.map((entry: string | { id: string; name?: string }) => {
              const id = typeof entry === 'string' ? entry : entry.id;
              const name = typeof entry === 'string' ? entry : (entry.name || entry.id);
              return {
                id,
                uploadedId: id,
                url: getUploadedImageUrl(id),
                name,
              };
            });
          }

          return {
            role: msg.role === 'assistant' ? 'agent' : 'user',
            content: messageContent,
            messageId: msg.id,
            isStreaming: false,
            isAgentMode: true,
            thinkingSteps: thinkingSteps,
            mcpApps,
            inlineBlocks,
            attachments,
            status: (msg as { status?: string })?.status === 'interrupted' ? 'interrupted' : undefined,
          };
        });

        // Drop any mcpApp parts the backend persisted in `running`/`pending` —
        // those came from a prior turn that crashed mid-stream and would
        // otherwise restore as a permanent loading shimmer on resume.
        setMessages(sanitizePendingMcpAppsInMessages(loadedMessages));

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

        // Also populate the store with loaded data so future tab switches are instant
        sse.store.initSession(id);
        sse.store.setSessionState(id, {
          messages: loadedMessages,
          toolEvents: allToolEvents,
          fileDiffs: allFileDiffs,
          thinkingSteps: [],
          sessionTitle: session.title,
          isLoading: false,
        });

        // Resume backend session
        const model = sse.getSelectedModel?.();
        if (!model) {
          console.warn('[Cowork] Skipping backend resume — no model selected. User must pick a model before sending.');
        } else {
          try {
            setIsResuming(true);
            await resumeSessionApi(id, model.providerId, model.modelName);
            console.log('[Cowork] Backend session resumed for:', id);
          } catch (resumeErr) {
            console.error('[Cowork] Failed to resume backend session:', resumeErr);
          } finally {
            setIsResuming(false);
          }
        }
      } else {
        // Session not found (404) — clear sessionId so downstream hooks
        // (useProjectFiles, cancelGeneration, sendMessage) stop using it.
        console.warn('[Cowork] Session not found (ghost):', id);
        setSessionId(null);
        setMessages([]);
        lastLoadedSessionRef.current = null;
      }
    } catch (err) {
      console.error('[Cowork] Error loading session:', err);
      setError(err instanceof Error ? err.message : 'Failed to load session');
      setMessages([]);
    } finally {
      setIsLoading(false);
      isCurrentlyLoadingRef.current = false;
    }
  }, [sse.resetState, sse.setToolEventsState, sse.setFileDiffsState, sse.setThinkingStepsState, sse.store]);

  /** Restore session from the in-memory store (instant tab switch, no DB fetch). */
  const restoreFromStore = useCallback((id: string) => {
    const storeState = sse.store.getState(id);
    if (!storeState) return false;

    console.log('[Cowork] Restoring from store:', id, `(${storeState.messages.length} messages)`);

    // Immediately update active session ref so SSE events route correctly
    // (don't wait for useEffect that calls setActiveSession)
    sse.store.setActiveSessionId(id);

    // Directly set all state from store — no resetState() to avoid flicker
    setError(null);
    setSessionId(id);
    setSessionTitle(storeState.sessionTitle);
    setMessages(storeState.messages);
    setIsLoading(false);

    // Restore per-session model selection so the UI shows the correct model
    const sessionModel = sse.store.getSessionModel(id);
    if (sessionModel && sse.setSelectedModel) {
      sse.setSelectedModel(sessionModel);
    }

    // Push all store state to React atomically (includes streaming state if session is working)
    sse.store.pushToReact(id);

    lastLoadedSessionRef.current = id;
    return true;
  }, [sse.resetState, sse.store, sse.setSelectedModel]);

  // Force-reload from DB when returning from overlay (may have added messages)
  useEffect(() => {
    const handler = (e: Event) => {
      const sid = (e as CustomEvent).detail?.sessionId;
      if (sid) {
        // Clear all caches and force a fresh DB load
        lastLoadedSessionRef.current = null;
        sse.store.removeSession(sid);
        loadSession(sid);
      }
    };
    window.addEventListener('overlay-session-return', handler);
    return () => window.removeEventListener('overlay-session-return', handler);
  }, [loadSession, sse.store]);

  // Main URL sync — the single source of truth for which session to display.
  // useLayoutEffect prevents a one-frame flash of stale content on navigation.
  useLayoutEffect(() => {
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
        // Try store first for instant display (no skeleton)
        const restored = restoreFromStore(urlSessionId);
        if (!restored) {
          // No store entry — load from DB (show skeleton)
          loadSession(urlSessionId);
        }
      }
    } else {
      // No session ID in URL (/cowork) - reset
      if (lastLoadedSessionRef.current !== null || messages.length > 0) {
        resetAllState();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSessionId, locationPathname, isOverlayMode]); // Include locationPathname to catch all navigation

  // Process all title updates (not just active session) so tabs and sidebar stay in sync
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

      // Also update the store's session title
      const storeState = sse.store.getState(updatedSessionId);
      if (storeState) {
        storeState.sessionTitle = title;
      }

      sse.clearSessionUpdates();
    }
  }, [sse.sessionUpdates, sessionId, sse.clearSessionUpdates, sse.store]);

  // "New Chat" event — reset everything when the user starts fresh
  useEffect(() => {
    const handleNewChat = () => {
      console.log('[Cowork] New chat event received');
      resetAllState();
    };

    window.addEventListener('cowork-new-chat', handleNewChat);
    return () => window.removeEventListener('cowork-new-chat', handleNewChat);
  }, [resetAllState]);

  return {
    sessionId,
    setSessionId,
    sessionTitle,
    folderPath,
    setFolderPath,
    folderName,
    setFolderName,
    isInitializing,
    setIsInitializing,
    isFolderConnected,

    messages,
    setMessages,
    isLoading,
    setIsLoading,
    isResuming,

    error,
    setError,

    lastLoadedSessionRef,
    skipNextUrlEffectRef,

    resetAllState,
    loadSession,

    navigate,
  };
};
