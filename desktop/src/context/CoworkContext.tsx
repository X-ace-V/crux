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
import { createPortal } from 'react-dom';
import { useCoworkSSE } from '../hooks/useCoworkSSE';
import { useSessionStore } from '../hooks/useSessionStore';
import {
  initCoworkSession,
  sendAgentMessage,
  cancelGeneration as cancelGenerationApi,
  fetchProviders,
  startSession,
} from '../api/coworkApi';
import { useCoworkSession } from './coworkcontextutils/useCoworkSession';
import { useEnvironment } from './EnvironmentContext';
import type { CoworkContextType } from './coworkcontextutils/coworkTypes';
import type { ChatImage, SelectedModel, ProviderStatus } from '../types/cowork';
import type { Message, Attachment } from '../types/chat';
import ApiKeyToast from '../components/ApiKeyToast';
import { API_BASE_URL } from '../api/axiosClient';
import { getAvailableImageGenOptions } from '../components/chat/ModelSelectMenu';
import * as userStorage from '../utils/userStorage';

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

  // Initialize backend session on mount (creates per-user dirs + boot sandbox)
  const [, setBackendReady] = useState(false);
  useEffect(() => {
    startSession()
      .then((res) => {
        console.log(`[CoworkProvider] Backend session ready: ${res.username} (${res.alreadyActive ? 'existing' : 'new'})`);
        setBackendReady(true);
      })
      .catch((err) => {
        console.error('[CoworkProvider] Failed to start backend session:', err);
        // Still set ready so the UI doesn't hang — features will fail gracefully
        setBackendReady(true);
      });
  }, []);

  // --- Tab close / page unload cleanup ---
  // When the user closes the tab or navigates away, fire a beacon to the backend
  // so it can stop all running sessions for this user and free up session slots.
  // Uses fetch with keepalive:true (survives page unload, sends cookies unlike sendBeacon cross-origin).
  useEffect(() => {
    const cleanup = () => {
      const url = `${API_BASE_URL}/sessions/cleanup`;
      try {
        // fetch with keepalive survives tab close AND sends credentials (cookies)
        fetch(url, {
          method: 'POST',
          keepalive: true,
          credentials: 'include',
          headers: { 'Content-Type': 'text/plain' },
          body: '',
        });
      } catch {
        // Best-effort — if this fails, the SSE disconnect grace timer on the backend
        // will clean up orphaned sessions after 30 seconds.
      }
    };

    // 'pagehide' is more reliable than 'beforeunload' on mobile Safari and bfcache scenarios
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('beforeunload', cleanup);

    return () => {
      window.removeEventListener('pagehide', cleanup);
      window.removeEventListener('beforeunload', cleanup);
    };
  }, []);

  // API key error toast state
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);
  const apiKeyErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showApiKeyError = useCallback((message: string) => {
    setApiKeyError(message);
    if (apiKeyErrorTimer.current) clearTimeout(apiKeyErrorTimer.current);
    apiKeyErrorTimer.current = setTimeout(() => setApiKeyError(null), 5000);
  }, []);


  // Per-session state store (ref-based map, no re-renders for background sessions)
  const store = useSessionStore();

  // SSE Hook (routes all events to the store)
  const sse = useCoworkSSE({
    enabled: true,
    store,
  });

  // Ref for selectedModel (so session hook can read it)
  const selectedModelRef = useRef<SelectedModel | null>(
    (() => {
      try {
        const stored = userStorage.getItem('cowork_selected_model');
        return stored ? JSON.parse(stored) : null;
      } catch {
        return null;
      }
    })()
  );

  // Session Hook (encapsulates session state, loading, URL sync, etc.)
  const session = useCoworkSession({
    sessionUpdates: sse.sessionUpdates,
    clearToolEvents: sse.clearToolEvents,
    clearFileDiffs: sse.clearFileDiffs,
    clearThinkingSteps: sse.clearThinkingSteps,
    clearSessionUpdates: sse.clearSessionUpdates,
    resetState: sse.resetState,
    setToolEventsState: sse.setToolEventsState,
    setFileDiffsState: sse.setFileDiffsState,
    setThinkingStepsState: sse.setThinkingStepsState,
    getSelectedModel: () => selectedModelRef.current as SelectedModel | null,
    // Session store
    store,
    // Injected route params
    urlSessionId: routeInfo.urlSessionId,
    navigate: routeInfo.navigate,
    locationPathname: routeInfo.locationPathname,
    isOverlayMode,
  });

  // Keep the store's active session in sync with the session hook's sessionId.
  // This is the bridge: when the active tab changes, the store knows where to
  // route React state updates.
  useEffect(() => {
    if (session.sessionId) {
      store.initSession(session.sessionId);
    }
    store.setActiveSession(session.sessionId, {
      setMessages: session.setMessages,
      setStreamingText: sse.setStreamingText,
      setCurrentMessageId: sse.setCurrentMessageId,
      setIsAgentWorking: sse.setIsAgentWorking,
      setIsThinkingComplete: sse.setIsThinkingComplete,
      setThinkingSteps: sse.setThinkingStepsState,
      setToolEvents: sse.setToolEventsState,
      setFileDiffs: sse.setFileDiffsState,
      setStreamingForSessionId: sse.setStreamingForSessionId,
      setIsLoading: session.setIsLoading,
    });
  }, [session.sessionId, store, session.setMessages, sse.setStreamingText, sse.setCurrentMessageId, sse.setIsAgentWorking, sse.setIsThinkingComplete, sse.setThinkingStepsState, sse.setToolEventsState, sse.setFileDiffsState, sse.setStreamingForSessionId, session.setIsLoading]);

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

  // Model Selection - persist to user-scoped storage
  const [selectedModel, setSelectedModelState] = useState<SelectedModel | null>(() => {
    try {
      const stored = userStorage.getItem('cowork_selected_model');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const setSelectedModel = useCallback((model: SelectedModel | null) => {
    setSelectedModelState(model);
    selectedModelRef.current = model;
    if (model) {
      userStorage.setItem('cowork_selected_model', JSON.stringify(model));
    } else {
      userStorage.removeItem('cowork_selected_model');
    }
  }, []);

  // Image Generation Model Selection - persist to user-scoped storage
  const [selectedImageModel, setSelectedImageModelState] = useState<string | null>(() => {
    return userStorage.getItem('cowork_selected_image_model');
  });

  const setSelectedImageModel = useCallback((imageModelId: string) => {
    setSelectedImageModelState(imageModelId);
    userStorage.setItem('cowork_selected_image_model', imageModelId);
  }, []);

  // Available Providers — null means not yet fetched (avoids showing "no API key" before load)
  // Re-read model preferences when user identity becomes available
  useEffect(() => {
    const handleUserReady = () => {
      try {
        const stored = userStorage.getItem('cowork_selected_model');
        const model = stored ? JSON.parse(stored) : null;
        setSelectedModelState(model);
        selectedModelRef.current = model;
      } catch { /* ignore */ }
      setSelectedImageModelState(userStorage.getItem('cowork_selected_image_model'));
    };
    window.addEventListener('user-storage-ready', handleUserReady);
    return () => window.removeEventListener('user-storage-ready', handleUserReady);
  }, []);

  const [availableProviders, setAvailableProviders] = useState<ProviderStatus[] | null>(null);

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

  // Auto-select image gen model based on available providers
  useEffect(() => {
    const providerIds = (availableProviders ?? []).filter(p => p.hasKey).map(p => p.id);
    const options = getAvailableImageGenOptions(providerIds);
    if (options.length === 1) {
      // Only one option: auto-select it
      setSelectedImageModel(options[0].id);
    } else if (options.length >= 2 && !selectedImageModel) {
      // Multiple options, none selected: default to gemini
      setSelectedImageModel('gemini');
    }
  }, [availableProviders, selectedImageModel, setSelectedImageModel]);

  // NOTE: The 5 message-syncing useEffects that were previously here have been
  // moved into the session store's process* methods (useSessionStore.ts).
  // They now run imperatively when SSE events arrive, updating both the store
  // map and React state (for the active session) in a single pass.

  // --- Clear cancel fallback timer when agent naturally stops working ---
  const wasAgentWorking = useRef(false);
  useEffect(() => {
    if (!sse.isAgentWorking && cancelFallbackRef.current) {
      clearTimeout(cancelFallbackRef.current);
      cancelFallbackRef.current = null;
    }
    // Safety net: if agent stopped (was working → now idle) but isLoading is stuck
    // true (can happen when the store's idle sync is skipped due to stale sync
    // callbacks in overlay mode), reset it so UI loading indicators stop.
    // Only trigger on actual transition (wasWorking → notWorking), NOT when
    // isLoading is first set (before events arrive).
    if (wasAgentWorking.current && !sse.isAgentWorking && session.isLoading) {
      session.setIsLoading(false);
    }
    wasAgentWorking.current = sse.isAgentWorking;
  }, [sse.isAgentWorking, session.isLoading]);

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
          sse.clearToolEvents();
          sse.clearFileDiffs();
          sse.clearThinkingSteps();

          // Set new session state
          session.setSessionId(response.sessionId);
          session.setFolderPath(path);
          session.setFolderName(name);

          // Init store entry and immediately set active session ID
          store.initSession(response.sessionId);
          store.setActiveSessionId(response.sessionId);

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
        const message = (err as any)?.response?.data?.error || (err instanceof Error ? err.message : 'Failed to connect folder');
        session.setError(message);
        console.error('[Cowork] Connect folder error:', message);
      } finally {
        session.setIsInitializing(false);
      }
    },
    [session.navigate, sse.clearToolEvents, sse.clearFileDiffs, sse.clearThinkingSteps, isOverlayMode, store]
  );

  const disconnectFolder = useCallback(() => {
    session.setFolderPath(null);
    session.setFolderName(null);
    session.setError(null);
    sse.resetState();
    console.log('[Cowork] Folder disconnected');
  }, [sse.resetState]);

  const sendMessage = useCallback(
    async (text: string, images?: ChatImage[], attachments?: Attachment[], mcpId?: string) => {
      if (!text.trim() && (!images || images.length === 0)) return;

      // If SSE is disconnected (network down), show network error immediately
      // instead of sending — avoids false "API key not set" from the backend.
      if (sse.isConnected === false) {
        session.setError('network');
        return;
      }

      let currentSessionId = session.sessionId;
      let isNewSession = false;
      if (!currentSessionId) {
        isNewSession = true;
        currentSessionId = crypto.randomUUID();
        session.setSessionId(currentSessionId);
        session.lastLoadedSessionRef.current = currentSessionId;
        session.skipNextUrlEffectRef.current = true; // Prevent URL effect from reloading

        // Init store entry and immediately set active session ID so SSE events
        // for this session route to React (don't wait for useEffect cycle)
        store.initSession(currentSessionId);
        store.setActiveSessionId(currentSessionId);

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
      sse.clearThinkingSteps();

      session.setMessages((prev) => [...prev, userMessage]);
      session.setIsLoading(true);
      session.setError(null);

      // Also update the store with the new user message
      const storeState = store.getState(currentSessionId);
      if (storeState) {
        storeState.messages = [...storeState.messages, userMessage];
        storeState.isLoading = true;
      }

      try {
        // Always use sendAgentMessage - OpenCode is always running (sandbox or folder mode)
        await sendAgentMessage(
          text,
          currentSessionId,
          coworkMode,
          selectedModel?.modelName || 'gemini-2.5-flash',
          selectedModel?.providerId || 'google',
          images,
          mcpId,
          selectedImageModel || undefined
        );
      } catch (err) {
        const rawError = (err as any)?.response?.data?.error;
        const message = typeof rawError === 'string' ? rawError : rawError?.message || (err instanceof Error ? err.message : 'Failed to send message');

        // API key errors: show toast and remove the user message (don't pollute chat).
        // Only match when there IS a server response (has status code) — otherwise
        // network errors (no internet) can false-positive on "api key" in the message.
        const hasServerResponse = !!(err as any)?.response?.status;
        if (hasServerResponse && (message.toLowerCase().includes('no api key') || message.toLowerCase().includes('api key'))) {
          showApiKeyError(message);
          session.setIsLoading(false);
          // Remove the user message we just added
          session.setMessages((prev) => prev.slice(0, -1));
          const storeState = store.getState(currentSessionId);
          if (storeState) {
            storeState.messages = storeState.messages.slice(0, -1);
            storeState.isLoading = false;
          }
          return;
        }

        session.setIsLoading(false);

        // ALWAYS sync store isLoading — otherwise pushToReact will
        // re-set React isLoading=true from the stale store on tab switch.
        const errStoreState = store.getState(currentSessionId);
        if (errStoreState) {
          errStoreState.isLoading = false;
          errStoreState.isAgentWorking = false;
        }

        const statusCode = (err as any)?.response?.status;

        // Session limit reached (503/429): show yellow banner (same pattern as 'network'),
        // remove user message, no chat response.
        if (statusCode === 503 || statusCode === 429) {
          // Remove the user message — don't pollute chat
          session.setMessages((prev) => prev.slice(0, -1));
          if (errStoreState) {
            errStoreState.messages = errStoreState.messages.slice(0, -1);
          }

          if (isNewSession) {
            // Undo the ghost session: clear ID, navigate home
            session.setSessionId(null);
            session.lastLoadedSessionRef.current = null;
            session.setMessages([]);
            if (!isOverlayMode) {
              session.navigate('/', { replace: true });
            }
          }
          session.setError('session-limit');
        } else if (/network|timeout|ECONNREFUSED|Internal Server Error|ERR_INTERNET|fetch failed/i.test(message)) {
          // Network/server errors: show banner, keep the user message visible
          session.setError('network');
        } else {
          session.setError(message);
          session.setMessages((prev) => [
            ...prev,
            {
              role: 'agent',
              content: `Error: ${message}`,
              isStreaming: false,
            },
          ]);
        }
      }
    },
    [session.sessionId, coworkMode, selectedModel, selectedImageModel, session.navigate, isOverlayMode, store]
  );

  const cancelGeneration = useCallback(async () => {
    const isBusy = sse.isAgentWorking || session.isLoading;
    if (!isBusy || !session.sessionId || isCancelling) return;

    // Reset UI immediately — don't wait for backend
    setIsCancelling(true);
    sse.resetState();
    session.setIsLoading(false);
    if (cancelFallbackRef.current) {
      clearTimeout(cancelFallbackRef.current);
      cancelFallbackRef.current = null;
    }

    // Also update the store so it's consistent
    const storeState = store.getState(session.sessionId);
    if (storeState) {
      storeState.isLoading = false;
      storeState.isAgentWorking = false;
    }

    // Fire cancel API in background (don't block UI).
    // Silently ignore 404 — session may have been cleaned up already.
    cancelGenerationApi(session.sessionId).catch((err) => {
      const status = (err as any)?.response?.status;
      if (status !== 404) {
        console.error('[Cowork] Cancel API error:', err);
      }
    }).finally(() => {
      setIsCancelling(false);
    });
  }, [sse.isAgentWorking, session.isLoading, session.sessionId, isCancelling, sse.resetState, session.setIsLoading, store]);

  const clearError = useCallback(() => {
    session.setError(null);
  }, []);

  // --- Response timeout: if loading for 45s with no SSE connection, show error ---
  useEffect(() => {
    if (!session.isLoading || sse.isConnected) return;

    const timeout = setTimeout(() => {
      if (session.isLoading && !sse.isConnected) {
        session.setError('Network error — cannot reach the AI provider. Check your internet connection.');
        session.setIsLoading(false);
        sse.resetState();
      }
    }, 10000); // 10s if SSE is disconnected (network is clearly down)

    return () => clearTimeout(timeout);
  }, [session.isLoading, sse.isConnected]);

  // --- Combine errors ---
  const combinedError = session.error || sse.error;

  // Guard isAgentWorking: only true when the working session matches the current session.
  const sessionScopedIsAgentWorking = sse.isAgentWorking &&
    (!sse.streamingForSessionId || sse.streamingForSessionId === session.sessionId);

  // --- Context Value ---
  const value: CoworkContextType = {
    sessionId: session.sessionId,
    sessionTitle: session.sessionTitle,
    folderPath: session.folderPath,
    folderName: session.folderName,
    isInitializing: session.isInitializing,
    isConnected: sse.isConnected ?? false,
    isFolderConnected: session.isFolderConnected,
    isAgentWorking: sessionScopedIsAgentWorking,
    isCancelling,
    streamingText: sse.streamingText,
    currentMessageId: sse.currentMessageId,
    toolEvents: sse.toolEvents,
    fileDiffs: sse.fileDiffs,
    thinkingSteps: sse.thinkingSteps,
    messages: session.messages,
    isLoading: session.isLoading,
    isResuming: session.isResuming,
    coworkMode,
    setCoworkMode,
    selectedModel,
    setSelectedModel,
    availableProviders,
    refreshProviders,
    selectedImageModel,
    setSelectedImageModel,
    connectFolder,
    disconnectFolder,
    sendMessage,
    cancelGeneration,
    clearToolEvents: sse.clearToolEvents,
    clearFileDiffs: sse.clearFileDiffs,
    error: combinedError,
    clearError,
  };

  const channelLabel = sse.channelError?.channel === 'whatsapp' ? 'WhatsApp' : 'Telegram';

  return (
    <CoworkContext.Provider value={value}>
      <RouteInfoContext.Provider value={setRouteInfo}>
        {children}
        {apiKeyError && <ApiKeyToast onClose={() => setApiKeyError(null)} />}
      </RouteInfoContext.Provider>
      {sse.channelError && createPortal(
        <div
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 animate-fade-in flex items-center gap-3 px-4 py-3 rounded-lg border border-red-500/40 bg-neutral-900/95 shadow-lg backdrop-blur-sm max-w-md"
          role="alert"
        >
          <svg className="w-5 h-5 text-red-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="text-sm text-neutral-200">
            {channelLabel}: {sse.channelError.message}
          </span>
          <button
            onClick={sse.clearChannelError}
            className="ml-auto text-neutral-400 hover:text-neutral-200 transition-colors"
            aria-label="Dismiss"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>,
        document.body,
      )}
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
