/**
 * Session lifecycle hook — handles creating, loading, resuming, and URL-syncing
 * chat sessions. Extracted from WorkspaceContext to keep the provider manageable.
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
} from '../../api/workspaceApi';
import {
  buildThinkingStepsFromReasoning,
  buildInlineBlocksFromParts,
  convertToolCallToEvent,
  convertFileDiff,
  mergeConsecutiveAgentMessages,
} from './workspaceUtils';
import type { ToolEvent, FileDiff, ContextUsage, StoredMessage, StoredMessagePart } from '../../types/workspace';
import type { Message, ThinkingStep, McpAppData, Attachment } from '../../types/chat';
import { sanitizePendingMcpAppsInMessages, type SessionStore } from '../../hooks/useSessionStore';

// Safety valve: if a session's DB load never settles (e.g. the backend is
// wedged), release the loading lock after this long so later tab switches can
// still load. Without it, one hung fetch would strand every future load and
// freeze the app until restart.
const LOAD_SESSION_TIMEOUT_MS = 20_000;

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
  setContextUsageState: (usage: ContextUsage | null) => void;
  setSessionCostState: (cost: number) => void;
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

// Per-session execution runtime ('local' | 'cloud'), cached module-side so it
// survives instant tab switches restored from the in-memory store (which does
// not carry it). Populated on DB load and when a new session is first sent.
const sessionRuntimeMap = new Map<string, 'local' | 'cloud'>();

// Per-session connected folder, cached module-side for the same reason as the
// runtime map above: the in-memory session store carries messages/title/model
// but NOT the folder, so a fast tab-switch restore had no folder to read and
// the previous session's folder leaked across chats. Populated on DB load and
// whenever a folder is connected or disconnected.
const sessionFolderMap = new Map<string, { folderPath: string | null; folderName: string | null }>();

export const useWorkspaceSession = (sse: SSEDeps) => {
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
  const [runtime, setRuntime] = useState<'local' | 'cloud'>('local');

  const lastLoadedSessionRef = useRef<string | null>(null);
  // Which session id is mid-load (null = idle). Per-session, NOT a global
  // boolean: a load for one tab must never block a switch to a different tab.
  const loadingSessionIdRef = useRef<string | null>(null);
  // Bumped on every load start. Lets a superseded or timed-out load detect that
  // a newer tab switch has taken over, so it doesn't clobber that session's state.
  const loadTokenRef = useRef(0);
  const skipNextUrlEffectRef = useRef(false);
  // Synchronous mirror of the URL's session id, updated at the top of the URL
  // sync effect BEFORE any awaiting load runs. A loadSession() may only commit
  // its results while its id still equals this. The load token alone is not
  // enough: the instant store-restore path can switch the displayed session
  // without this load ever seeing a newer token in the right order, so a slow
  // load that resolves late would otherwise clobber the chat the user is now
  // viewing — desyncing the view from the URL and freezing on one chat.
  const currentUrlSessionRef = useRef<string | undefined>(urlSessionId);

  const isFolderConnected = !!sessionId && !!folderPath;

  /** Wipe all session state — used when starting fresh or navigating to /. */
  const resetAllState = useCallback(() => {
    setSessionId(null);
    setSessionTitle(null);
    setFolderPath(null);
    setFolderName(null);
    setMessages([]);
    setRuntime('local');
    setError(null);
    setIsLoading(false);
    sse.clearToolEvents();
    sse.clearFileDiffs();
    sse.clearThinkingSteps();
    sse.resetState();
    lastLoadedSessionRef.current = null;
    // Reset the skip latch too: if a prior navigate(replace) set it but the URL
    // didn't actually change, a stale true here would swallow the NEXT URL sync
    // (e.g. "close all tabs" → navigate('/')), stranding the app until restart.
    skipNextUrlEffectRef.current = false;
    // Supersede + release any in-flight load so its late result can't bleed
    // into the fresh state (e.g. starting a new chat while a slow load hangs).
    loadTokenRef.current++;
    loadingSessionIdRef.current = null;
  }, [sse.clearToolEvents, sse.clearFileDiffs, sse.clearThinkingSteps, sse.resetState]);

  /** Load a session from the DB — fetches messages, tool events, diffs, then resumes the backend. */
  const loadSession = useCallback(async (id: string) => {
    // Already showing this session, or it's already mid-load — nothing to do.
    if (lastLoadedSessionRef.current === id) return;
    if (loadingSessionIdRef.current === id) return;

    // A DIFFERENT session may be loading — don't block on it, supersede it.
    // Bump the token (so that load's results are ignored when they settle) and
    // claim the lock for this id. The old global boolean lock made every tab
    // switch wait on whatever loaded first, and stranded forever if it hung.
    const token = ++loadTokenRef.current;
    loadingSessionIdRef.current = id;

    // Immediately update active session ref so SSE events route correctly
    sse.store.setActiveSessionId(id);

    setError(null);
    setIsLoading(true);
    setMessages([]);
    // Reset ALL SSE state (including streamingText, isAgentWorking, etc.)
    // so transient state from the previous session doesn't bleed through
    sse.resetState();

    // Safety valve: a hung backend must never strand the loading lock. If this
    // load hasn't settled in time, release the lock (only if it's still ours)
    // so future tab switches can retry instead of the whole app freezing.
    const timeoutId = setTimeout(() => {
      if (loadTokenRef.current === token) {
        loadingSessionIdRef.current = null;
        setIsLoading(false);
        setError('Loading this chat timed out. Try switching to it again.');
      }
    }, LOAD_SESSION_TIMEOUT_MS);

    try {
      const session = await fetchSession(id);

      // Drop these results if a newer switch superseded this load (token) OR the
      // URL has already moved to a different session. The token catches "a newer
      // load started"; the URL check is the authoritative guard against a late
      // load clobbering the session the user is now viewing (e.g. they switched
      // back to a chat served instantly from the store, which shares no token
      // with this load). Without the URL check the view desyncs and freezes.
      //
      // The overlay window has no router URL (no RouteSync feeds urlSessionId),
      // so currentUrlSessionRef is permanently undefined there and would drop
      // EVERY load — breaking app→overlay adoption and in-overlay resume. In
      // overlay mode the token alone is the correct guard.
      if (loadTokenRef.current !== token) return;
      if (!isOverlayMode && currentUrlSessionRef.current !== id) return;

      if (session) {
        setSessionId(id);
        setSessionTitle(session.title);
        setFolderPath(session.folderPath);

        // Lock the input box to the session's stored runtime (immutable origin).
        const loadedRuntime: 'local' | 'cloud' = session.runtime === 'cloud' ? 'cloud' : 'local';
        setRuntime(loadedRuntime);
        sessionRuntimeMap.set(id, loadedRuntime);

        // Dispatch title event so tabs update atomically (sessionId + title paired)
        if (session.title) {
          window.dispatchEvent(new CustomEvent('session-title-updated', {
            detail: { sessionId: id, title: session.title },
          }));
        }

        const loadedFolderName = session.folderPath
          ? (session.folderPath.split(/[/\\]/).pop() || session.folderPath)
          : null;
        setFolderName(loadedFolderName);
        // Cache for instant tab-switch restores (the in-memory store doesn't carry folder).
        sessionFolderMap.set(id, { folderPath: session.folderPath, folderName: loadedFolderName });

        // Collect all tool events and file diffs from messages
        const allToolEvents: ToolEvent[] = [];
        const allFileDiffs: FileDiff[] = [];

        const loadedMessages: Message[] = session.messages.map((msg: StoredMessage) => {
          // Compaction divider marker (persisted by the backend as an assistant
          // message carrying a single `compaction` part). Rebuild the full-width
          // "Context compacted" separator so the compaction survives a reload.
          const compactionPart = msg.parts?.find(
            (p: StoredMessagePart) => (p as { type?: string }).type === 'compaction',
          );
          if (compactionPart) {
            return {
              role: 'agent',
              content: '',
              messageId: msg.id,
              isCompactionDivider: true,
              inlineBlocks: [{
                type: 'compaction',
                model: (compactionPart as { model?: string }).model || '',
                status: 'done',
              }],
            } as Message;
          }

          // For assistant messages, extract tools, diffs, reasoning
          if (msg.role === 'assistant') {
            // Convert tool calls with proper parsedData mapping
            if (msg.toolCalls && msg.toolCalls.length > 0) {
              const toolEventsFromMsg = msg.toolCalls.map((tc) =>
                convertToolCallToEvent(tc, msg.id)
              );
              allToolEvents.push(...toolEventsFromMsg);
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

        // Collapse contiguous agent messages from one user turn into a single
        // bubble — matches live mode where the reopen logic keeps a turn in
        // one message. Without this, sessions with subagents replay as N
        // bubbles each with their own copy button.
        const mergedMessages = mergeConsecutiveAgentMessages(loadedMessages);

        // Drop any mcpApp parts the backend persisted in `running`/`pending` —
        // those came from a prior turn that crashed mid-stream and would
        // otherwise restore as a permanent loading shimmer on resume.
        setMessages(sanitizePendingMcpAppsInMessages(mergedMessages));

        // Set accumulated tool events and file diffs
        if (allToolEvents.length > 0) {
          sse.setToolEventsState(allToolEvents);
        }

        if (allFileDiffs.length > 0) {
          sse.setFileDiffsState(allFileDiffs);
        }

        // Hydrate the context-window meter from the backend's process-level
        // snapshot (attached to the session-load response). One call per
        // activation — no polling, no resume re-emit. Push to React DIRECTLY
        // (like toolEvents/fileDiffs above) rather than via processContextUsage's
        // isActive gate: the overlay's resetAllState() nulls sessionId, firing
        // setActiveSession(null) during this await, so the store's activeSession
        // ref can be transiently null here. loadSession only ever runs for the
        // session being switched to, so an unconditional push is correct. Still
        // cache it in the store Map for instant tab-switch restores. Null after
        // a cold start → meter stays blank (acceptable).
        if (session.contextUsage) {
          sse.setContextUsageState(session.contextUsage);
          sse.store.processContextUsage(id, {
            sessionId: id,
            messageId: 'hydrate',
            used: session.contextUsage.used,
            limit: session.contextUsage.limit,
            percent: session.contextUsage.percent,
            model: session.contextUsage.model,
            tokens: session.contextUsage.tokens,
          });
        }

        // Hydrate the durable per-session cost so the meter is correct the moment
        // the session loads (survives reload AND backend restart). Absolute set,
        // not accumulate — it's the authoritative running total from the DB.
        if (typeof session.cost === 'number') {
          sse.setSessionCostState(session.cost);
          sse.store.setSessionCostTotal(id, session.cost);
        }

        lastLoadedSessionRef.current = id;

        // Also populate the store with loaded data so future tab switches are instant
        sse.store.initSession(id);
        sse.store.setSessionState(id, {
          messages: mergedMessages,
          toolEvents: allToolEvents,
          fileDiffs: allFileDiffs,
          thinkingSteps: [],
          sessionTitle: session.title,
          isLoading: false,
        });

        // Resume backend session
        const model = sse.getSelectedModel?.();
        if (!model) {
          console.warn('[Workspace] Skipping backend resume. No model selected. User must pick a model before sending.');
        } else {
          try {
            setIsResuming(true);
            // "opencode-free" is a synthetic menu group; the backend only knows
            // the real `opencode` provider (keyless). Without this remap, resume
            // fails the provider-key gate with a 400. Mirrors the send path.
            const resumeProviderId = model.providerId === 'opencode-free' ? 'opencode' : model.providerId;
            await resumeSessionApi(id, resumeProviderId, model.modelName);
          } catch (resumeErr) {
            console.error('[Workspace] Failed to resume backend session:', resumeErr);
          } finally {
            setIsResuming(false);
          }
        }
      } else {
        // Session not found (404) — clear sessionId so downstream hooks
        // (useProjectFiles, cancelGeneration, sendMessage) stop using it.
        console.warn('[Workspace] Session not found (ghost):', id);
        setSessionId(null);
        setMessages([]);
        lastLoadedSessionRef.current = null;
      }
    } catch (err) {
      if (loadTokenRef.current !== token) return;
      console.error('[Workspace] Error loading session:', err);
      setError(err instanceof Error ? err.message : 'Failed to load session');
      setMessages([]);
    } finally {
      clearTimeout(timeoutId);
      // Only clear the lock if it's still ours — a newer load may have claimed
      // it while we were awaiting.
      if (loadTokenRef.current === token) {
        setIsLoading(false);
        loadingSessionIdRef.current = null;
      }
    }
  }, [sse.resetState, sse.setToolEventsState, sse.setFileDiffsState, sse.setContextUsageState, sse.setThinkingStepsState, sse.store]);

  /** Restore session from the in-memory store (instant tab switch, no DB fetch). */
  const restoreFromStore = useCallback((id: string) => {
    const storeState = sse.store.getState(id);
    if (!storeState) return false;

    // Supersede any in-flight DB load. restoreFromStore is the instant path;
    // without bumping the token and releasing the lock here, a slower
    // loadSession() that is still awaiting (common in prod when the backend
    // resume hangs) would pass its own token check when it finally settles and
    // CLOBBER the session we are restoring now — pinning lastLoadedSessionRef
    // out of sync with the URL and freezing the view on one chat until restart.
    loadTokenRef.current++;
    loadingSessionIdRef.current = null;

    // Immediately update active session ref so SSE events route correctly
    // (don't wait for useEffect that calls setActiveSession)
    sse.store.setActiveSessionId(id);

    // Directly set all state from store — no resetState() to avoid flicker
    setError(null);
    setSessionId(id);
    setSessionTitle(storeState.sessionTitle);
    setMessages(storeState.messages);
    setRuntime(sessionRuntimeMap.get(id) ?? 'local');
    // Restore the connected folder for THIS session. Default to null when the
    // session has no cached folder so a folder-less chat never inherits the
    // previously displayed workspace.
    const folderInfo = sessionFolderMap.get(id);
    setFolderPath(folderInfo?.folderPath ?? null);
    setFolderName(folderInfo?.folderName ?? null);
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

  // Purge a deleted session from all in-memory state so it can't be re-restored
  // (cached live state, runtime/folder caches) and so a wedged load for it is
  // released. Only the per-session entries are touched — other tabs untouched.
  useEffect(() => {
    const handler = (e: Event) => {
      const sid = (e as CustomEvent).detail?.sessionId;
      if (!sid) return;
      sse.store.removeSession(sid);
      sessionRuntimeMap.delete(sid);
      sessionFolderMap.delete(sid);
      if (loadingSessionIdRef.current === sid) {
        loadTokenRef.current++;
        loadingSessionIdRef.current = null;
      }
      // If the deleted session is the one on screen, drop the pointer so a
      // later navigation reloads from scratch instead of matching the guard.
      if (lastLoadedSessionRef.current === sid) {
        lastLoadedSessionRef.current = null;
      }
    };
    window.addEventListener('session-deleted', handler);
    return () => window.removeEventListener('session-deleted', handler);
  }, [sse.store]);

  // Main URL sync — the single source of truth for which session to display.
  // useLayoutEffect prevents a one-frame flash of stale content on navigation.
  useLayoutEffect(() => {
    // Record the intended session synchronously (before any awaiting load) so an
    // in-flight loadSession() can tell the URL moved on before it commits.
    currentUrlSessionRef.current = urlSessionId;

    if (isOverlayMode) return;

    // Skip if we just created a session (prevents reload after sendMessage creates one)
    if (skipNextUrlEffectRef.current) {
      skipNextUrlEffectRef.current = false;
      return;
    }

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
      // No session ID in URL (/workspace) - reset
      if (lastLoadedSessionRef.current !== null || messages.length > 0) {
        resetAllState();
      }
    }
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
      resetAllState();
    };

    window.addEventListener('workspace-new-chat', handleNewChat);
    return () => window.removeEventListener('workspace-new-chat', handleNewChat);
  }, [resetAllState]);

  const rememberRuntime = useCallback((id: string, r: 'local' | 'cloud') => {
    sessionRuntimeMap.set(id, r);
  }, []);

  const rememberFolder = useCallback((id: string, path: string | null, name: string | null) => {
    sessionFolderMap.set(id, { folderPath: path, folderName: name });
  }, []);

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
    runtime,
    setRuntime,
    rememberRuntime,
    rememberFolder,

    error,
    setError,

    lastLoadedSessionRef,
    skipNextUrlEffectRef,

    resetAllState,
    loadSession,

    navigate,
  };
};
