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
import { useCoworkSSE } from '../hooks/useCoworkSSE';
import { useSessionCache } from '../hooks/useSessionCache';
import {
  initCoworkSession,
  sendAgentMessage,
  cancelGeneration as cancelGenerationApi,
  fetchProviders,
} from '../api/coworkApi';
import { useCoworkSession } from './coworkcontextutils/useCoworkSession';
import { useEnvironment } from './EnvironmentContext';
import type { CoworkContextType } from './coworkcontextutils/coworkTypes';
import type { ChatImage, SelectedModel, ProviderStatus } from '../types/cowork';
import type { Message, Attachment } from '../types/chat';

const CoworkContext = createContext<CoworkContextType | null>(null);

// Detect overlay window via URL params (constant, never changes)
const isOverlayWindow = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('overlay') === 'true';

// --- Route Info Context (for RouteSync bridge) ---

export interface RouteInfo {
  urlSessionId?: string;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  locationPathname: string;
}

type SetRouteInfo = (info: RouteInfo) => void;

const RouteInfoContext = createContext<SetRouteInfo | null>(null);

export const useRouteInfo = (): SetRouteInfo => {
  const ctx = useContext(RouteInfoContext);
  if (!ctx) {
    throw new Error('useRouteInfo must be used within a CoworkProvider');
  }
  return ctx;
};

// --- Provider ---

interface CoworkProviderProps {
  children: ReactNode;
}

const noopNavigate = (_path: string, _options?: { replace?: boolean }) => {};

export const CoworkProvider = ({ children }: CoworkProviderProps) => {
  const { isOverlayMode } = useEnvironment();

  // Route info from RouteSync bridge
  const routeInfoRef = useRef<RouteInfo>({
    urlSessionId: undefined,
    navigate: noopNavigate,
    locationPathname: '/',
  });
  const [routeInfo, setRouteInfoState] = useState<RouteInfo>({
    urlSessionId: undefined,
    navigate: noopNavigate,
    locationPathname: '/',
  });

  const setRouteInfo = useCallback((info: RouteInfo) => {
    routeInfoRef.current = info;
    setRouteInfoState(info);
  }, []);

  // Session cache for instant switching between active sessions
  const cache = useSessionCache();

  // We need sessionId early for SSE filtering — track it via ref
  // (will be synced from the session hook below)
  const activeSessionIdRef = useRef<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  // SSE Hook (with session filtering)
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
    streamingForSessionId,
    clearToolEvents,
    clearFileDiffs,
    clearThinkingSteps,
    clearSessionUpdates,
    resetState: resetSSEState,
    setToolEventsState,
    setFileDiffsState,
    setThinkingStepsState,
    setActiveSessionIdImmediate,
  } = useCoworkSSE({
    enabled: true,
    activeSessionId,
    onIdleWhileAway: cache.markIdleWhileAway,
    bufferBackgroundText: cache.bufferBackgroundText,
  });

  // Ref for selectedModel (so session hook can read it)
  const selectedModelRef = useRef<SelectedModel | null>(
    (() => {
      try {
        const stored = localStorage.getItem('cowork_selected_model');
        return stored ? JSON.parse(stored) : null;
      } catch {
        return null;
      }
    })()
  );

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
    setActiveSessionIdImmediate,
    getSelectedModel: () => selectedModelRef.current as SelectedModel | null,
    // Current SSE state for snapshotting
    toolEvents,
    fileDiffs,
    thinkingSteps,
    // Session cache
    cache: {
      saveSnapshot: cache.saveSnapshot,
      getSnapshot: cache.getSnapshot,
      hasSnapshot: cache.hasSnapshot,
      wasIdleWhileAway: cache.wasIdleWhileAway,
      clearIdleWhileAway: cache.clearIdleWhileAway,
    },
    // Injected route params
    urlSessionId: routeInfo.urlSessionId,
    navigate: routeInfo.navigate,
    locationPathname: routeInfo.locationPathname,
    isOverlayMode,
  });

  // Keep activeSessionId in sync with session hook's sessionId
  useEffect(() => {
    if (session.sessionId !== activeSessionIdRef.current) {
      activeSessionIdRef.current = session.sessionId;
      setActiveSessionId(session.sessionId);
    }
  }, [session.sessionId]);

  // Overlay activation — listen for IPC with sessionId each time overlay is shown
  useEffect(() => {
    if (!isOverlayWindow) return;
    const cleanup = window.electronAPI?.onOverlayActivate?.((sessionId) => {
      session.resetAllState(); // Clear previous session state
      if (sessionId) {
        session.loadSession(sessionId);
      }
    });
    return () => cleanup?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Stable IPC listener — session methods are ref-stable

  // Cowork Mode
  const [coworkMode, setCoworkMode] = useState<'build' | 'plan'>('build');

  // Cancel state
  const [isCancelling, setIsCancelling] = useState(false);
  const cancelFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Model Selection - persist to localStorage
  const [selectedModel, setSelectedModelState] = useState<SelectedModel | null>(() => {
    try {
      const stored = localStorage.getItem('cowork_selected_model');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const setSelectedModel = useCallback((model: SelectedModel | null) => {
    setSelectedModelState(model);
    selectedModelRef.current = model;
    if (model) {
      localStorage.setItem('cowork_selected_model', JSON.stringify(model));
    } else {
      localStorage.removeItem('cowork_selected_model');
    }
  }, []);

  // Available Providers
  const [availableProviders, setAvailableProviders] = useState<ProviderStatus[]>([]);

  const refreshProviders = useCallback(async () => {
    try {
      const providers = await fetchProviders();
      setAvailableProviders(providers);
    } catch (err) {
      console.error('[Cowork] Failed to fetch providers:', err);
    }
  }, []);

  // Fetch providers on mount
  useEffect(() => {
    refreshProviders();
  }, [refreshProviders]);

  // --- Sync SSE thinking steps to messages ---
  useEffect(() => {
    if (thinkingSteps.length === 0) return;
    // Guard: reject if streaming data is for a different session, or if we have
    // no active session (new chat view) but SSE data is tagged to some session.
    if (streamingForSessionId && streamingForSessionId !== session.sessionId) return;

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
    // Guard: reject if streaming data is for a different session, or if we have
    // no active session (new chat view) but SSE data is tagged to some session.
    if (streamingForSessionId && streamingForSessionId !== session.sessionId) return;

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

  // --- Sync tool events to messages as activeToolCalls (for chat indicator) ---
  useEffect(() => {
    // Only sync non-mcp_app tools (those are handled separately)
    const relevantTools = toolEvents.filter((t) => t.displayType !== 'mcp_app');
    if (relevantTools.length === 0) return;
    if (streamingForSessionId && streamingForSessionId !== session.sessionId) return;

    const toolCalls = relevantTools.map((t) => ({
      name: t.tool,
      status: t.status,
    }));

    session.setMessages((prev) => {
      if (prev.length === 0) return prev;
      const lastIdx = prev.length - 1;
      const lastMsg = prev[lastIdx];
      if (lastMsg.role !== 'agent') return prev;

      // Skip if identical
      const existingKey = (lastMsg.activeToolCalls || []).map((t) => `${t.name}:${t.status}`).join(',');
      const newKey = toolCalls.map((t) => `${t.name}:${t.status}`).join(',');
      if (existingKey === newKey) return prev;

      const updated = [...prev];
      updated[lastIdx] = { ...lastMsg, activeToolCalls: toolCalls };
      return updated;
    });
  }, [toolEvents]);

  // --- Sync MCP App tool events to messages ---
  useEffect(() => {
    // Collect all completed mcp_app events from the current agent turn.
    // In multi-step tool chains the tool events and the final text response
    // have different SDK messageIds, so we cannot restrict to currentMessageId.
    const mcpAppEvents = toolEvents.filter(
      (t) => t.displayType === 'mcp_app' && t.status === 'completed'
    );
    if (mcpAppEvents.length === 0) return;
    if (streamingForSessionId && streamingForSessionId !== session.sessionId) return;

    session.setMessages((prev) => {
      if (prev.length === 0) return prev;

      // Find the last agent message (streaming or completed)
      const lastIdx = prev.length - 1;
      const lastMsg = prev[lastIdx];
      if (lastMsg.role !== 'agent') return prev;

      const allMcpApps = mcpAppEvents.map((e) => ({
        id: e.id,
        appType: e.data.appType || 'excalidraw',
        elements: e.data.elements || '',
        toolName: e.data.toolName || e.tool,
        textContent: e.data.textContent || '',
        // Canva-specific
        designId: e.data.designId || '',
        title: e.data.title || '',
        editUrl: e.data.editUrl || '',
        viewUrl: e.data.viewUrl || '',
        thumbnailUrl: e.data.thumbnailUrl || '',
        candidates: e.data.candidates || undefined,
        // Stitch-specific
        imageUrl: e.data.imageUrl || '',
        screens: e.data.screens || undefined,
        code: e.data.code || '',
        // Remotion-specific
        sourceCode: e.data.sourceCode || '',
        files: e.data.files || undefined,
        filePath: e.data.filePath || '',
        compositionId: e.data.compositionId || '',
        renderStatus: e.data.renderStatus || '',
        videoUrl: e.data.videoUrl || '',
        bundleUrl: e.data.bundleUrl || '',
        renderId: e.data.renderId || '',
        durationInFrames: e.data.durationInFrames || 0,
        fps: e.data.fps || 0,
        width: e.data.width || 0,
        height: e.data.height || 0,
      }));

      // Remotion: merge ALL create_video events' files into a single card.
      // Defer until agent is idle so all files/metadata are finalized before rendering.
      const remotionApps = isAgentWorking
        ? []
        : allMcpApps.filter((a) => a.appType === 'remotion');
      const nonRemotionApps = allMcpApps.filter((a) => a.appType !== 'remotion');

      if (remotionApps.length > 0) {
        const mergedFiles: Record<string, string> = {};
        for (const app of remotionApps) {
          if (app.files && typeof app.files === 'object') {
            Object.assign(mergedFiles, app.files);
          }
        }
        // Prefer the latest successful event; fall back to last event
        const successEvents = remotionApps.filter((a) => a.renderStatus !== 'error');
        const latest = successEvents.length > 0
          ? successEvents[successEvents.length - 1]
          : remotionApps[remotionApps.length - 1];
        // Keep the best (largest non-zero) metadata across all calls
        let bestDuration = 0;
        let bestFps = 0;
        let bestWidth = 0;
        let bestHeight = 0;
        for (const app of remotionApps) {
          if ((app.durationInFrames || 0) > bestDuration) bestDuration = app.durationInFrames || 0;
          if ((app.fps || 0) > bestFps) bestFps = app.fps || 0;
          if ((app.width || 0) > bestWidth) bestWidth = app.width || 0;
          if ((app.height || 0) > bestHeight) bestHeight = app.height || 0;
        }
        nonRemotionApps.push({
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

      // Deduplicate non-remotion: when multiple tools return the same screen
      // (e.g. stitch_list_screens then stitch_get_screen), keep the one with
      // the most data. Key by imageUrl for stitch/canva, by elements hash for excalidraw.
      const seen = new Map<string, typeof nonRemotionApps[0]>();
      for (const app of nonRemotionApps) {
        const key = app.appType === 'remotion' ? 'remotion' : (app.imageUrl || app.thumbnailUrl || app.elements || app.id);
        const existing = seen.get(key);
        if (!existing) {
          seen.set(key, app);
        } else {
          const existingScore = (existing.screens?.length || 0) + (existing.code ? 1 : 0);
          const newScore = (app.screens?.length || 0) + (app.code ? 1 : 0);
          if (newScore > existingScore) seen.set(key, app);
        }
      }
      const mcpApps = Array.from(seen.values());

      // Skip update if identical (include remotion file count to detect data changes)
      const existingKey = (lastMsg.mcpApps || []).map((a) => `${a.id}:${a.appType === 'remotion' ? Object.keys(a.files || {}).length : ''}`).join(',');
      const newKey = mcpApps.map((a) => `${a.id}:${a.appType === 'remotion' ? Object.keys(a.files || {}).length : ''}`).join(',');
      if (existingKey === newKey) return prev;

      const updated = [...prev];
      updated[lastIdx] = { ...lastMsg, mcpApps };
      return updated;
    });
  }, [toolEvents, session.messages.length, isAgentWorking]);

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

  // --- Clear cancel fallback timer when agent naturally stops working ---
  useEffect(() => {
    if (!isAgentWorking && cancelFallbackRef.current) {
      clearTimeout(cancelFallbackRef.current);
      cancelFallbackRef.current = null;
    }
  }, [isAgentWorking]);

  // --- Actions ---

  const connectFolder = useCallback(
    async (path: string, name: string) => {
      session.setIsInitializing(true);
      session.setError(null);

      try {
        // Backend creates new session and returns the new sessionId
        const response = await initCoworkSession(
          path,
          selectedModel?.providerId || 'google',
          selectedModel?.modelName || 'gemini-2.5-flash'
        );

        if (response.success && response.sessionId) {
          // Clear previous state
          session.setMessages([]);
          clearToolEvents();
          clearFileDiffs();
          clearThinkingSteps();

          // Set new session state
          session.setSessionId(response.sessionId);
          session.setOpencodeSessionId(response.opencodeSessionId || null);
          session.setFolderPath(path);
          session.setFolderName(name);

          // Navigate to new session (skip in overlay mode)
          session.lastLoadedSessionRef.current = response.sessionId;
          session.skipNextUrlEffectRef.current = true;
          if (!isOverlayMode) {
            session.navigate(`/c/${response.sessionId}`, { replace: true });
          }

          console.log('[Cowork] Folder connected:', name, 'New session:', response.sessionId);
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
    [session.navigate, clearToolEvents, clearFileDiffs, clearThinkingSteps, isOverlayMode]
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
    async (text: string, images?: ChatImage[], attachments?: Attachment[], mcpId?: string) => {
      if (!text.trim() && (!images || images.length === 0)) return;

      let currentSessionId = session.sessionId;
      if (!currentSessionId) {
        currentSessionId = crypto.randomUUID();
        session.setSessionId(currentSessionId);
        session.lastLoadedSessionRef.current = currentSessionId;
        session.skipNextUrlEffectRef.current = true; // Prevent URL effect from reloading
        if (!isOverlayMode) {
          session.navigate(`/c/${currentSessionId}`, { replace: true });
        }

        // Notify sidebar to prepend the new session without full refetch
        window.dispatchEvent(new CustomEvent('new-chat-created', {
          detail: { sessionId: currentSessionId },
        }));
      }

      const userMessage: Message = {
        role: 'user',
        content: text,
        attachments: attachments,
      };

      // Clear previous thinking steps for new message (tool events persist)
      clearThinkingSteps();

      session.setMessages((prev) => [...prev, userMessage]);
      session.setIsLoading(true);
      session.setError(null);

      try {
        // Always use sendAgentMessage - OpenCode is always running (sandbox or folder mode)
        await sendAgentMessage(
          text,
          currentSessionId,
          coworkMode,
          selectedModel?.modelName || 'gemini-2.5-flash',
          selectedModel?.providerId || 'google',
          images,
          mcpId
        );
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
    [session.sessionId, coworkMode, selectedModel, session.navigate, isOverlayMode]
  );

  const cancelGeneration = useCallback(async () => {
    const isBusy = isAgentWorking || session.isLoading;
    console.log('[Cowork] cancelGeneration called, guards:', { isAgentWorking, isLoading: session.isLoading, sessionId: session.sessionId, isCancelling });
    if (!isBusy || !session.sessionId || isCancelling) return;

    setIsCancelling(true);
    try {
      await cancelGenerationApi(session.sessionId);
      console.log('[Cowork] Cancel API call succeeded');
      // Immediately reset state — backend is idle now, don't wait for SSE event
      if (cancelFallbackRef.current) {
        clearTimeout(cancelFallbackRef.current);
        cancelFallbackRef.current = null;
      }
      resetSSEState();
      session.setIsLoading(false);
    } catch (err) {
      console.error('[Cowork] Cancel generation error:', err);
      // On error, force-reset so user isn't stuck with the stop button
      resetSSEState();
      session.setIsLoading(false);
    } finally {
      setIsCancelling(false);
    }
  }, [isAgentWorking, session.isLoading, session.sessionId, isCancelling, resetSSEState, session.setIsLoading]);

  const clearError = useCallback(() => {
    session.setError(null);
  }, []);

  // --- Combine errors ---
  const combinedError = session.error || sseError;

  // Guard isAgentWorking: only true when the working session matches the current session.
  // This prevents a stale SSE flag from a different session leaking into the current tab's UI.
  const sessionScopedIsAgentWorking = isAgentWorking &&
    (!streamingForSessionId || streamingForSessionId === session.sessionId);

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
    isAgentWorking: sessionScopedIsAgentWorking,
    isCancelling,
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
    selectedModel,
    setSelectedModel,
    availableProviders,
    refreshProviders,
    connectFolder,
    disconnectFolder,
    sendMessage,
    cancelGeneration,
    clearToolEvents,
    clearFileDiffs,
    error: combinedError,
    clearError,
  };

  return (
    <CoworkContext.Provider value={value}>
      <RouteInfoContext.Provider value={setRouteInfo}>
        {children}
      </RouteInfoContext.Provider>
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
