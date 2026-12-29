/**
 * Central Workspace context — wires together SSE event streams, the per-session store,
 * session lifecycle (create / load / resume / cancel), model selection, file uploads,
 * and error handling. Provides the useWorkspace() hook consumed by all chat components.
 */

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useWorkspaceSSE } from '../hooks/useWorkspaceSSE';
import { useSessionStore } from '../hooks/useSessionStore';
import {
  initWorkspaceSession,
  sendAgentMessage,
  cancelGeneration as cancelGenerationApi,
  fetchProviders,
  startSession,
  endSessionApi,
  setBashModeApi,
  respondBashApprovalApi,
} from '../api/workspaceApi';
import { useWorkspaceSession } from './workspacecontextutils/useWorkspaceSession';
import { useEnvironment } from './EnvironmentContext';
import { useTheme } from './ThemeContext';
import { useUser } from './UserContext';
import type { WorkspaceContextType, OverlayMessage } from './workspacecontextutils/workspaceTypes';
import type { ChatImage, SelectedModel, ProviderStatus, BashMode } from '../types/workspace';
import type { Message, Attachment } from '../types/chat';
import ApiKeyToast from '../components/ApiKeyToast';
import WorkspaceToast, { type WorkspaceToastKind } from '../components/WorkspaceToast';
import { API_BASE_URL, getLocalToken } from '../api/axiosClient';
import { getAvailableImageGenOptions } from '../components/chat/ModelSelectMenu';
import * as userStorage from '../utils/userStorage';
import { classifyError, extractErrorMessage } from '../utils/errors';
import { setSessionBusySnapshot } from '../utils/sessionBusyEvents';

const WorkspaceContext = createContext<WorkspaceContextType | null>(null);

// Constant — overlay windows are identified by a query param, never changes at runtime
const isOverlayWindow = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('overlay') === 'true';

// Route info bridge — decouples Workspace from react-router so it works in overlay windows too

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
    throw new Error('useRouteInfo must be used within a WorkspaceProvider');
  }
  return ctx;
};

interface WorkspaceProviderProps {
  children: ReactNode;
}

const noopNavigate = (_path: string, _options?: { replace?: boolean }) => {};

export const WorkspaceProvider = ({ children }: WorkspaceProviderProps) => {
  const { isOverlayMode } = useEnvironment();
  const { user, authActive } = useUser();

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

  // Boot the backend session (creates user dirs + sandbox) — non-blocking.
  // Waits for the local user so it runs once per window.
  const [, setBackendReady] = useState(false);
  useEffect(() => {
    if (!user) return;
    startSession()
      .then(() => {
        setBackendReady(true);
      })
      .catch((err) => {
        console.error('[WorkspaceProvider] Failed to start backend session:', err);
        // Still mark ready so the UI doesn't hang — features fail gracefully
        setBackendReady(true);
      });
  }, [user]);

  // On tab close / page unload, notify the backend to release session slots.
  // fetch + keepalive survives unload and sends cookies (unlike sendBeacon cross-origin).
  useEffect(() => {
    const cleanup = () => {
      const url = `${API_BASE_URL}/sessions/cleanup`;
      try {
        fetch(url, {
          method: 'POST',
          keepalive: true,
          credentials: 'include',
          headers: { 'Content-Type': 'text/plain', Authorization: `Bearer ${getLocalToken() ?? ''}` },
          body: '',
        });
      } catch {
        // Best-effort — backend's SSE disconnect grace timer handles orphans
      }
    };

    // pagehide is more reliable than beforeunload on mobile Safari / bfcache
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('beforeunload', cleanup);

    return () => {
      window.removeEventListener('pagehide', cleanup);
      window.removeEventListener('beforeunload', cleanup);
    };
  }, []);

  const [apiKeyError, setApiKeyError] = useState<string | null>(null);
  const apiKeyErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showApiKeyError = useCallback((message: string) => {
    setApiKeyError(message);
    if (apiKeyErrorTimer.current) clearTimeout(apiKeyErrorTimer.current);
    apiKeyErrorTimer.current = setTimeout(() => setApiKeyError(null), 5000);
  }, []);

  // Workspace connect/disconnect lifecycle toast — auto-dismisses on success/idle states.
  const [workspaceToast, setWorkspaceToast] = useState<{ kind: WorkspaceToastKind; message: string } | null>(null);
  const workspaceToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showWorkspaceToast = useCallback((kind: WorkspaceToastKind, message: string, autoDismissMs?: number) => {
    setWorkspaceToast({ kind, message });
    if (workspaceToastTimer.current) clearTimeout(workspaceToastTimer.current);
    if (autoDismissMs) {
      workspaceToastTimer.current = setTimeout(() => setWorkspaceToast(null), autoDismissMs);
    }
  }, []);

  const store = useSessionStore();

  const sse = useWorkspaceSSE({
    enabled: authActive,
    store,
  });

  // Initialized as null — populated by 'user-storage-ready' once activeUserId is set.
  // Reading here would use the global (unscoped) key and leak the previous user's model.
  const selectedModelRef = useRef<SelectedModel | null>(null);

  // Ref-based setter so useWorkspaceSession (called before the useState below) can update model
  const setSelectedModelRef = useRef<(model: SelectedModel | null) => void>(() => {});

  const session = useWorkspaceSession({
    sessionUpdates: sse.sessionUpdates,
    clearToolEvents: sse.clearToolEvents,
    clearFileDiffs: sse.clearFileDiffs,
    clearThinkingSteps: sse.clearThinkingSteps,
    clearSessionUpdates: sse.clearSessionUpdates,
    resetState: sse.resetState,
    setToolEventsState: sse.setToolEventsState,
    setFileDiffsState: sse.setFileDiffsState,
    setContextUsageState: sse.setContextUsageState,
    setSessionCostState: sse.setSessionCostState,
    setThinkingStepsState: sse.setThinkingStepsState,
    getSelectedModel: () => selectedModelRef.current as SelectedModel | null,
    setSelectedModel: (model: SelectedModel | null) => setSelectedModelRef.current(model),
    store,
    urlSessionId: routeInfo.urlSessionId,
    navigate: routeInfo.navigate,
    locationPathname: routeInfo.locationPathname,
    isOverlayMode,
  });

  // Bridge: keep the store's active session in sync with the session hook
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
      setContextUsage: sse.setContextUsageState,
      setSessionCost: sse.setSessionCostState,
      setStreamingForSessionId: sse.setStreamingForSessionId,
      setIsLoading: session.setIsLoading,
    });
  }, [session.sessionId, store, session.setMessages, sse.setStreamingText, sse.setCurrentMessageId, sse.setIsAgentWorking, sse.setIsThinkingComplete, sse.setThinkingStepsState, sse.setToolEventsState, sse.setFileDiffsState, sse.setContextUsageState, sse.setSessionCostState, sse.setStreamingForSessionId, session.setIsLoading]);

  // Overlay: listen for IPC activation with a sessionId each time the overlay opens
  const lastActivatedSessionRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!isOverlayWindow) return;
    const cleanup = window.electronAPI?.onOverlayActivate?.((sessionId) => {
      const next = sessionId || null;
      // Always refresh providers when the overlay is shown: it's dormant/throttled
      // while hidden, so a key/subscription change made in desktop Settings may not
      // have been picked up via the storage ping yet. Runs before the dedupe below
      // so it happens even when re-activating the same session.
      void refreshProvidersRef.current();
      // Skip if we're already on this session — the answer window receives the
      // control window's sessionId on every change, and resetting mid-stream
      // would wipe a streaming response.
      if (lastActivatedSessionRef.current === next) return;
      lastActivatedSessionRef.current = next;
      session.resetAllState(); // Clear previous session state
      if (next) {
        session.loadSession(next);
      }
    });
    return () => cleanup?.();
  }, []); // Stable IPC listener — session methods are ref-stable

  const [workspaceMode, setWorkspaceModeState] = useState<'build' | 'plan'>('build');
  // Persisted (and cross-window synced) so Build/Plan can't silently differ
  // between the desktop and overlay — it rides into the send payload, so a drift
  // means one window sends in a mode the other isn't showing.
  const setWorkspaceMode = useCallback((mode: 'build' | 'plan') => {
    setWorkspaceModeState(mode);
    try { userStorage.setItem('workspace_mode', mode); } catch { /* ignore */ }
  }, []);
  const [isCancelling, setIsCancelling] = useState(false);
  // Live sessionId for the storage listener (registered once) to read per-session
  // MCP/bash selections for the CURRENT session without re-subscribing.
  const sessionIdRef = useRef<string | null>(null);
  sessionIdRef.current = session.sessionId;
  const cancelFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // MCP selection — persisted per session via localStorage so overlay↔desktop windows share state.
  // A 'pending' key holds the selection before the first sessionId is assigned.
  // New key (v2) holds string[]; old `workspace_session_mcp` (string) is legacy and ignored.
  const STORAGE_KEY = 'workspace_session_mcps';

  const readMcpMap = useCallback((): Record<string, string[]> => {
    try {
      const raw = userStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }, []);

  const writeMcpMap = useCallback((map: Record<string, string[]>) => {
    try { userStorage.setItem(STORAGE_KEY, JSON.stringify(map)); } catch {}
  }, []);

  const [selectedMcpIdsState, setSelectedMcpIdsState] = useState<string[]>(() => {
    const sid = session.sessionId;
    if (!sid) return [];
    return readMcpMap()[sid] ?? [];
  });

  const toggleSelectedMcp = useCallback((mcpId: string) => {
    setSelectedMcpIdsState((prev) => {
      const next = prev.includes(mcpId)
        ? prev.filter((id) => id !== mcpId)
        : [...prev, mcpId];
      const sid = session.sessionId || 'pending';
      const map = readMcpMap();
      if (next.length > 0) map[sid] = next;
      else delete map[sid];
      writeMcpMap(map);
      return next;
    });
  }, [session.sessionId, readMcpMap, writeMcpMap]);

  const clearSelectedMcps = useCallback(() => {
    setSelectedMcpIdsState([]);
    const sid = session.sessionId || 'pending';
    const map = readMcpMap();
    delete map[sid];
    writeMcpMap(map);
  }, [session.sessionId, readMcpMap, writeMcpMap]);

  // Agent self-service: when the agent activates a connector mid-turn via the
  // use_connector tool, the backend emits `connector_activated`. We do NOT pop a
  // toast — the agent's inline use_connector step already shows it happened.
  // We only silently reflect it in the plus-menu selection so the connector
  // shows as active and the user keeps it. Additive — never removes selections.
  useEffect(() => {
    const activated = sse.connectorActivated;
    if (!activated) return;

    // Mirror into the selection only for the session the event belongs to.
    if (activated.sessionId === session.sessionId) {
      setSelectedMcpIdsState((prev) => {
        if (prev.includes(activated.id)) return prev;
        const next = [...prev, activated.id];
        const sid = session.sessionId || 'pending';
        const map = readMcpMap();
        map[sid] = next;
        writeMcpMap(map);
        return next;
      });
    }

    sse.clearConnectorActivated();
  }, [sse, session.sessionId, readMcpMap, writeMcpMap]);

  // Mirror of the above: when the agent deactivates a connector mid-turn via the
  // stop_connector tool, the backend emits `connector_deactivated`. Drop it from
  // the plus-menu capsule so the selection reflects it's no longer active.
  // Subtractive — only removes the one connector the event names.
  useEffect(() => {
    const deactivated = sse.connectorDeactivated;
    if (!deactivated) return;

    if (deactivated.sessionId === session.sessionId) {
      setSelectedMcpIdsState((prev) => {
        if (!prev.includes(deactivated.id)) return prev;
        const next = prev.filter((id) => id !== deactivated.id);
        const sid = session.sessionId || 'pending';
        const map = readMcpMap();
        map[sid] = next;
        writeMcpMap(map);
        return next;
      });
    }

    sse.clearConnectorDeactivated();
  }, [sse, session.sessionId, readMcpMap, writeMcpMap]);

  // When sessionId changes: migrate 'pending' entry or restore from storage for the new session
  const prevSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    const sid = session.sessionId;
    const prev = prevSessionIdRef.current;
    prevSessionIdRef.current = sid;

    const map = readMcpMap();

    if (sid && !prev && map['pending']) {
      // First message just created a sessionId — migrate pending entry
      const pendingMcps = map['pending'];
      delete map['pending'];
      map[sid] = pendingMcps;
      writeMcpMap(map);
      setSelectedMcpIdsState(pendingMcps);
    } else if (sid) {
      // Session switch — restore from storage
      setSelectedMcpIdsState(map[sid] ?? []);
    } else {
      // No session (e.g. new chat) — clear
      setSelectedMcpIdsState([]);
    }
  }, [session.sessionId, readMcpMap, writeMcpMap]);

  // ── Per-session bash access mode (desktop/overlay gate) ──
  // Persisted per sessionId (like MCP selection) so overlay↔desktop windows and
  // tab-switches agree; every session defaults to 'no_access'. Only the
  // non-default 'full_access' is stored, so a missing key reads as no_access.
  const BASH_MODE_STORAGE_KEY = 'workspace_session_bash_mode';

  const readBashModeMap = useCallback((): Record<string, BashMode> => {
    try {
      const raw = userStorage.getItem(BASH_MODE_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }, []);

  const writeBashModeMap = useCallback((map: Record<string, BashMode>) => {
    try { userStorage.setItem(BASH_MODE_STORAGE_KEY, JSON.stringify(map)); } catch {}
  }, []);

  const [bashMode, setBashModeState] = useState<BashMode>(() => {
    const sid = session.sessionId;
    if (!sid) return 'no_access';
    return readBashModeMap()[sid] ?? 'no_access';
  });

  const setBashMode = useCallback((mode: BashMode) => {
    setBashModeState(mode);
    const sid = session.sessionId || 'pending';
    const map = readBashModeMap();
    if (mode === 'no_access') delete map[sid]; // default — don't persist
    else map[sid] = mode;
    writeBashModeMap(map);
    // Push live so it affects the very next command; also rides on the next send.
    if (session.sessionId) setBashModeApi(session.sessionId, mode);
  }, [session.sessionId, readBashModeMap, writeBashModeMap]);

  // On session switch: migrate a 'pending' choice made before the first send, or
  // restore this session's stored mode (default no_access).
  const prevBashSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    const sid = session.sessionId;
    const prev = prevBashSessionIdRef.current;
    prevBashSessionIdRef.current = sid;
    const map = readBashModeMap();

    if (sid && !prev && map['pending'] !== undefined) {
      const pending = map['pending'];
      delete map['pending'];
      map[sid] = pending;
      writeBashModeMap(map);
      setBashModeState(pending);
      setBashModeApi(sid, pending);
    } else if (sid) {
      setBashModeState(map[sid] ?? 'no_access');
    } else {
      setBashModeState('no_access');
    }
  }, [session.sessionId, readBashModeMap, writeBashModeMap]);

  // Beep once when a bash approval prompt appears (No Access mode). This runs in
  // both the main window and the overlay, so both may fire the IPC — the Electron
  // main process dedupes by approvalId and plays a single system beep.
  const lastBeepedApprovalRef = useRef<string | null>(null);
  useEffect(() => {
    const id = sse.bashApproval?.approvalId;
    if (!id || lastBeepedApprovalRef.current === id) return;
    lastBeepedApprovalRef.current = id;
    window.electronAPI?.notifyApprovalPending?.(id);
  }, [sse.bashApproval]);

  // Answer a pending bash-command approval (No Access mode). Optimistically
  // clears the prompt; the backend also broadcasts bash_approval_resolved.
  const respondBashApproval = useCallback((approvalId: string, decision: 'allow' | 'deny') => {
    const sid = sse.bashApproval?.sessionId || session.sessionId;
    sse.clearBashApproval(approvalId);
    if (sid) respondBashApprovalApi(sid, approvalId, decision).catch(() => {});
  }, [sse, session.sessionId]);

  // Model selection — populated by 'user-storage-ready' once activeUserId is set
  const [selectedModel, setSelectedModelState] = useState<SelectedModel | null>(null);

  const setSelectedModel = useCallback((model: SelectedModel | null) => {
    setSelectedModelState(model);
    selectedModelRef.current = model;
    if (model) {
      userStorage.setItem('workspace_selected_model', JSON.stringify(model));
    } else {
      userStorage.removeItem('workspace_selected_model');
    }
  }, []);
  setSelectedModelRef.current = setSelectedModel;

  // Image generation model — populated by 'user-storage-ready' once activeUserId is set
  const [selectedImageModel, setSelectedImageModelState] = useState<string | null>(null);

  const setSelectedImageModel = useCallback((imageModelId: string) => {
    setSelectedImageModelState(imageModelId);
    userStorage.setItem('workspace_selected_image_model', imageModelId);
  }, []);

  // Re-read model preferences once the user identity resolves
  useEffect(() => {
    const handleUserReady = () => {
      try {
        const stored = userStorage.getItem('workspace_selected_model');
        let model = stored ? JSON.parse(stored) : null;
        if (model) {
          let mutated = false;
          // providerId rename: 'grok' → 'xai' (OpenCode/models.dev canonical ID)
          if (model.providerId === 'grok') {
            model = { ...model, providerId: 'xai' };
            mutated = true;
          }
          // modelName rename: legacy / retired IDs → active canonical models.
          // Targets must be models still in the catalog so a migrated selection
          // never lands on a deprecated or retired id.
          const MODEL_NAME_MIGRATIONS: Record<string, string> = {
            'claude-sonnet-4':                'claude-sonnet-4-6',
            'claude-opus-4':                  'claude-opus-4-8',
            'claude-opus-4.5':                'claude-opus-4-6',
            // Grok models retired May 15, 2026 → their official redirect targets.
            'grok-4-fast':                    'grok-4.3',
            'grok-4.1-fast':                  'grok-4.3',
            'grok-4-fast-reasoning':          'grok-4.3',
            'grok-4-fast-non-reasoning':      'grok-4.3',
            'grok-code-fast-1':               'grok-4.3',
            // Gemini previews retired Mar/May 2026 → current stable lines.
            'gemini-3-pro-preview':           'gemini-3.1-pro-preview',
            'gemini-3.1-flash-lite-preview':  'gemini-3.1-flash-lite',
          };
          if (model.modelName && MODEL_NAME_MIGRATIONS[model.modelName]) {
            model = { ...model, modelName: MODEL_NAME_MIGRATIONS[model.modelName] };
            mutated = true;
          }
          // Ids bundled opencode no longer resolves, keyed by provider so Copilot's same-named
          // models are left alone. Dropped ids go to that provider's current default.
          const PROVIDER_MODEL_MIGRATIONS: Record<string, [string, string[]]> = {
            google:     ['gemini-3.8-flash', ['gemini-3.5-flash']],
            anthropic:  ['claude-fable-5', ['claude-opus-4-5', 'claude-sonnet-4-5', 'claude-opus-4-1', 'claude-sonnet-4-0', 'claude-opus-4-0']],
            openai:     ['gpt-5.6-sol', ['gpt-5.4-nano', 'gpt-5.3-codex', 'gpt-5', 'gpt-5-mini', 'gpt-5-nano']],
            xai:        ['grok-4.5', ['grok-build-0.1', 'grok-4.20', 'grok-4.20-multi-agent', 'grok-4', 'grok-3-mini']],
            openrouter: ['openrouter/free', [
              'openai/gpt-5.3-chat', 'openai/gpt-5.2-chat', 'openai/gpt-5', 'openai/gpt-5-nano',
              'anthropic/claude-opus-4.8-fast', 'anthropic/claude-opus-4.7-fast', 'x-ai/grok-build-0.1', 'x-ai/grok-4',
              'z-ai/glm-5-turbo', 'moonshotai/kimi-k2.5', 'moonshotai/kimi-k2-thinking', 'qwen/qwen3.6-max-preview',
            ]],
          };
          const [target, dropped] = PROVIDER_MODEL_MIGRATIONS[model.providerId] ?? ['', []];
          if (dropped.includes(model.modelName)) {
            model = { ...model, modelName: target };
            mutated = true;
          }
          if (mutated) {
            userStorage.setItem('workspace_selected_model', JSON.stringify(model));
          }
        }
        setSelectedModelState(model);
        selectedModelRef.current = model;
      } catch { /* ignore */ }
      setSelectedImageModelState(userStorage.getItem('workspace_selected_image_model'));
      const storedMode = userStorage.getItem('workspace_mode');
      if (storedMode === 'plan' || storedMode === 'build') setWorkspaceModeState(storedMode);
      // Provider keys are per-user — re-fetch for the newly identified user
      refreshProvidersRef.current();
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
      console.error('[Workspace] Failed to fetch providers:', err);
      // Transition out of the null "loading" state on failure too — otherwise
      // downstream components (ModelSelectMenu) treat undefined as "show all"
      // and display every provider as if configured. Empty array reflects
      // reality: we have no confirmed keys for this user on this machine.
      setAvailableProviders([]);
    }
  }, []);

  // Stable ref so the user-storage-ready handler (registered once) always calls the latest version
  const refreshProvidersRef = useRef(refreshProviders);
  refreshProvidersRef.current = refreshProviders;

  // Refresh providers locally AND tell the OTHER window to refresh. Provider /
  // subscription / local-endpoint changes only happen in the desktop Settings
  // tree, so without this ping the pre-warmed overlay keeps a stale "not
  // configured" view and blocks sends. Writing a storage key fires a `storage`
  // event in every OTHER same-origin window (never the writer), so no loop. The
  // value must change each call, hence the timestamp+nonce.
  const notifyProvidersChanged = useCallback(async () => {
    await refreshProviders();
    try { userStorage.setItem('providers_changed', `${Date.now()}:${Math.random()}`); } catch { /* ignore */ }
  }, [refreshProviders]);

  // Cross-window state sync (desktop ↔ overlay). Both windows share localStorage
  // (same origin, default partition), so a `storage` event fires in every window
  // EXCEPT the writer. We mirror each changed value into local state WITHOUT
  // writing back (no feedback loop). This is the single place that keeps the
  // pre-warmed overlay from drifting from the desktop. Covers: selected model,
  // image model, Build/Plan mode, per-session MCP + bash selections, and a
  // providers-changed ping that triggers a provider re-fetch.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      const key = e.key; // null on localStorage.clear() → re-sync everything
      const hit = (suffix: string) => key === null || key.endsWith(suffix);

      if (hit('workspace_selected_model')) {
        let next: SelectedModel | null = null;
        try { const s = userStorage.getItem('workspace_selected_model'); next = s ? JSON.parse(s) : null; } catch { next = null; }
        const cur = selectedModelRef.current;
        if (!(cur?.providerId === next?.providerId && cur?.modelName === next?.modelName)) {
          setSelectedModelState(next);
          selectedModelRef.current = next;
        }
      }
      if (hit('workspace_selected_image_model')) {
        setSelectedImageModelState(userStorage.getItem('workspace_selected_image_model'));
      }
      if (hit('workspace_mode')) {
        const m = userStorage.getItem('workspace_mode');
        if (m === 'plan' || m === 'build') setWorkspaceModeState(m);
      }
      if (hit('providers_changed')) {
        void refreshProvidersRef.current();
      }
      if (hit(STORAGE_KEY)) {
        const sid = sessionIdRef.current;
        if (sid) setSelectedMcpIdsState(readMcpMap()[sid] ?? []);
      }
      if (hit(BASH_MODE_STORAGE_KEY)) {
        const sid = sessionIdRef.current;
        if (sid) setBashModeState(readBashModeMap()[sid] ?? 'no_access');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [readMcpMap, readBashModeMap]);

  // Initial fetch — gated on user so pre-auth overlay doesn't 401.
  // Re-runs via user-storage-ready when user identity resolves.
  useEffect(() => {
    if (!user) return;
    refreshProviders();
  }, [user, refreshProviders]);

  // Fresh install (no saved choice): preselect the first keyless opencode Free model.
  // The backend always lists the Free group (static fallback when offline).
  useEffect(() => {
    if (selectedModelRef.current || userStorage.getItem('workspace_selected_model')) return;
    const free = availableProviders?.find((p) => p.id === 'opencode')?.freeModels?.[0];
    if (free) setSelectedModel({ providerId: 'opencode-free', modelName: free });
  }, [availableProviders, setSelectedModel]);

  // Auto-select image gen model: single option → auto-pick, multiple → default to gemini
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
      if (session.sessionId) {
        const storeState = store.getState(session.sessionId);
        if (storeState) {
          storeState.isLoading = false;
          storeState.isAgentWorking = false;
        }
        setSessionBusySnapshot(session.sessionId, false);
      }
    }
    wasAgentWorking.current = sse.isAgentWorking;
  }, [sse.isAgentWorking, session.isLoading, session.sessionId, store]);

  // --- Actions ---

  const connectFolder = useCallback(
    async (path: string, name: string) => {
      session.setIsInitializing(true);
      session.setError(null);

      if (!selectedModel) {
        session.setError('Please select a model before connecting a folder.');
        session.setIsInitializing(false);
        return;
      }

      showWorkspaceToast('connecting', `Connecting to ${name}`);

      try {
        // Backend creates new session and returns the new sessionId
        const response = await initWorkspaceSession(
          path,
          // "opencode-free" is a synthetic menu group; the backend knows only the
          // real `opencode` provider, so map it back when sending.
          selectedModel.providerId === 'opencode-free' ? 'opencode' : selectedModel.providerId,
          selectedModel.modelName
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
          // Pin the folder for this session so a later instant tab-switch
          // restore shows the right workspace instead of a leaked one.
          session.rememberFolder(response.sessionId, path, name);

          // Init store entry and immediately set active session ID
          store.initSession(response.sessionId);
          store.setActiveSessionId(response.sessionId);
          store.setSessionModel(response.sessionId, selectedModel);

          // Notify sidebar to prepend the new session row. Without this, a
          // folder-connect creates a session the sidebar never learns about
          // until the next full refetch — and the title-update path only
          // patches existing rows, so the chat stays invisible.
          window.dispatchEvent(new CustomEvent('new-chat-created', {
            detail: { sessionId: response.sessionId },
          }));

          // Tell useProjectFiles to retry-fetch with backoff — the backend may
          // still be enumerating the folder when the first /files call lands.
          window.dispatchEvent(new CustomEvent('workspace-folder-connected', {
            detail: { sessionId: response.sessionId },
          }));

          // Navigate to new session (skip in overlay mode)
          session.lastLoadedSessionRef.current = response.sessionId;
          session.skipNextUrlEffectRef.current = true;
          if (!isOverlayMode) {
            session.navigate(`/c/${response.sessionId}`, { replace: true });
          }

          showWorkspaceToast('connected', `Connected to ${name}`, 2500);
        } else {
          // response.error may be a non-string payload — guard so Error()
          // can't swallow an object as "[object Object]".
          const errMsg = typeof response.error === 'string' && response.error
            ? response.error
            : 'Failed to initialize session';
          throw new Error(errMsg);
        }
      } catch (err: unknown) {
        const message = classifyError(extractErrorMessage(err, 'Failed to connect folder')).message;
        session.setError(message);
        console.error('[Workspace] Connect folder error:', message);
        setWorkspaceToast(null);
      } finally {
        session.setIsInitializing(false);
      }
    },
    [session.navigate, sse.clearToolEvents, sse.clearFileDiffs, sse.clearThinkingSteps, isOverlayMode, store, selectedModel, showWorkspaceToast]
  );

  const disconnectFolder = useCallback(async () => {
    const name = session.folderName;
    const id = session.sessionId;
    showWorkspaceToast('disconnecting', name ? `Disconnecting ${name}` : 'Disconnecting workspace');

    // Frontend cleanup first so the UI feels instant
    session.setFolderPath(null);
    session.setFolderName(null);
    if (id) session.rememberFolder(id, null, null);
    session.setError(null);
    sse.resetState();

    // Backend shutdown — best-effort. endSessionApi swallows its own errors.
    if (id) {
      await endSessionApi(id);
    }

    showWorkspaceToast('disconnected', name ? `Disconnected from ${name}` : 'Workspace disconnected', 2500);
  }, [sse.resetState, session.folderName, session.sessionId, showWorkspaceToast]);

  const sendMessage = useCallback(
    async (text: string, images?: ChatImage[], attachments?: Attachment[], mcpIds?: string[], variant?: string) => {
      if (!text.trim() && (!images || images.length === 0)) return;

      // If SSE is disconnected (network down), show network error immediately
      // instead of sending — avoids false "API key not set" from the backend.
      // Also short-circuit on navigator.onLine: the SSE socket is on localhost
      // and may still report connected during a WAN-only drop, so without this
      // the user can blast a message into the void on a brand-new offline blip
      // before useWorkspaceSSE's offline handler propagates isConnected=false.
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (sse.isConnected === false || isOffline) {
        session.setError('network');
        return;
      }

      if (!selectedModel) {
        session.setError('Please select a model before sending a message.');
        return;
      }

      // Pre-send gate: block only if the chosen provider is truly unconfigured.
      // A provider is usable via an API key OR a connected subscription (and local
      // endpoints carry hasKey=true) — so a sub-backed provider (hasKey=false but
      // hasSubscription=true) must NOT be blocked here.
      // opencode Zen/Go (ids opencode / opencode-go / opencode-free) are always
      // usable: free models run keyless and paid models return a
      // clear billing error at request time — so never block them on a key/subscription.
      const isOpencode = selectedModel.providerId.startsWith('opencode');
      const providerStatus = availableProviders?.find((p) => p.id === selectedModel.providerId);
      if (!isOpencode && providerStatus && !providerStatus.hasKey && !providerStatus.hasSubscription) {
        showApiKeyError(`${providerStatus.name} isn't configured. Add a key or connect a subscription in Settings.`);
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
        store.setSessionModel(currentSessionId, selectedModel);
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

      // Also update the store with the new user message and current model
      const storeState = store.getState(currentSessionId);
      if (storeState) {
        storeState.messages = [...storeState.messages, userMessage];
        storeState.isLoading = true;
        // New turn — lift the post-stop guard so this turn's agent events flow.
        storeState.cancelledTurn = false;
      }
      setSessionBusySnapshot(currentSessionId, true);
      store.setSessionModel(currentSessionId, selectedModel);

      // Tell the Electron main process the agent is now busy. Without this,
      // a soft-close (X) that lands BEFORE the SSE stream confirms agent
      // start would see `agentWorking=false` and kill the backend
      // mid-request. The post-SSE useEffect handles the false transition.
      window.electronAPI?.setAgentWorking?.(true);

      try {
        // Always use sendAgentMessage - OpenCode is always running (sandbox or folder mode)
        await sendAgentMessage(
          text,
          currentSessionId,
          workspaceMode,
          selectedModel.modelName,
          // "opencode-free" maps to the real `opencode` provider on send.
          selectedModel.providerId === 'opencode-free' ? 'opencode' : selectedModel.providerId,
          images,
          mcpIds,
          selectedImageModel || undefined,
          variant,
          bashMode,
          isOverlayMode ? 'overlay' : 'desktop'
        );
      } catch (err: unknown) {
        // Send failed before SSE could ever confirm — clear the busy flag
        // we just set so the next soft-close doesn't defer forever.
        window.electronAPI?.setAgentWorking?.(false);
        const message = classifyError(extractErrorMessage(err, 'Failed to send message')).message;

        // API key errors: show toast and remove the user message (don't pollute chat).
        // Only match when there IS a server response (has status code) — otherwise
        // network errors (no internet) can false-positive on "api key" in the message.
        const hasServerResponse = !!(err as { response?: { status?: number } })?.response?.status;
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
          setSessionBusySnapshot(currentSessionId, false);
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
        setSessionBusySnapshot(currentSessionId, false);

        const statusCode = (err as any)?.response?.status;

        if (statusCode === 409 && (err as any)?.response?.data?.error === 'browser_busy') {
          session.setMessages((prev) => prev.slice(0, -1));
          if (errStoreState) {
            errStoreState.messages = errStoreState.messages.slice(0, -1);
          }
          session.setError(message);
          return;
        }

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
    [session.sessionId, workspaceMode, selectedModel, selectedImageModel, session.navigate, isOverlayMode, store, availableProviders, showApiKeyError, bashMode]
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

    // Mark the turn cancelled in the store: this finalizes the in-flight bubble
    // immediately AND drops any late/buffered agent events so they can't re-open
    // it and hang the loader (the core fix for the stop-while-busy hang).
    store.markCancelled(session.sessionId);
    setSessionBusySnapshot(session.sessionId, false);

    // Fire cancel API in background (don't block UI).
    // Silently ignore 404 — session may have been cleaned up already.
    cancelGenerationApi(session.sessionId).catch((err) => {
      const status = (err as any)?.response?.status;
      if (status !== 404) {
        console.error('[Workspace] Cancel API error:', err);
      }
    }).finally(() => {
      setIsCancelling(false);
    });
  }, [sse.isAgentWorking, session.isLoading, session.sessionId, isCancelling, sse.resetState, session.setIsLoading, store]);

  const clearError = useCallback(() => {
    session.setError(null);
    sse.clearError();
  }, [sse.clearError]);

  // --- Reconnect exhaustion: clear the spinner only after all SSE retries fail ---
  // Short blips should self-heal via the existing reconnect cycle
  // (10 × 15s = 2.5 min) and lastSeq replay, without ever disturbing the
  // user's pending message. We don't error out at 10s anymore — that fired
  // during the first reconnect attempt and threw a misleading
  // "cannot reach the AI provider" message at the user. The disconnected
  // banner in ChatPage handles the visible UX once retries truly exhaust;
  // here we just stop the spinner so the chat input is usable again.
  useEffect(() => {
    if (!session.isLoading) return;
    if (sse.reconnectState !== 'disconnected') return;
    session.setIsLoading(false);
    sse.resetState();
    if (session.sessionId) {
      const storeState = store.getState(session.sessionId);
      if (storeState) {
        storeState.isLoading = false;
        storeState.isAgentWorking = false;
      }
      setSessionBusySnapshot(session.sessionId, false);
    }
  }, [session.isLoading, session.sessionId, sse.reconnectState, sse.resetState, store]);

  // --- Combine errors ---
  const combinedError = session.error || sse.error;

  // Unified message for the overlay's single status banner. The overlay has no
  // chat/welcome surface, so every workspace message (folder-connect errors,
  // missing-key warnings, connect/disconnect status) funnels into one banner
  // rendered in the cluster — same spot/style as the Live Assist "Marking your
  // screen" indicator. Errors win over status toasts. Desktop is unaffected
  // (it keeps its own top-center toasts + inline ChatPage error).
  const overlayMessage = useMemo<OverlayMessage | null>(() => {
    if (combinedError) return { text: combinedError, severity: 'error' };
    if (apiKeyError) return { text: apiKeyError, severity: 'error' };
    if (workspaceToast) {
      const severity: OverlayMessage['severity'] =
        workspaceToast.kind === 'connected' ? 'success'
        : workspaceToast.kind === 'connecting' || workspaceToast.kind === 'disconnecting' ? 'progress'
        : 'info';
      return { text: workspaceToast.message, severity };
    }
    return null;
  }, [combinedError, apiKeyError, workspaceToast]);

  const dismissOverlayMessage = useCallback(() => {
    clearError();
    setApiKeyError(null);
    setWorkspaceToast(null);
  }, [clearError]);

  // Guard isAgentWorking: only true when the working session matches the current session.
  const sessionScopedIsAgentWorking = sse.isAgentWorking &&
    (!sse.streamingForSessionId || sse.streamingForSessionId === session.sessionId);

  // Mirror agent-working state into the Electron main process so a soft-close
  // (X with background mode on) that lands mid-task can defer the backend
  // shutdown until the response finishes. Push the raw `sse.isAgentWorking`
  // (not the session-scoped flag) so the deferral covers any active session.
  useEffect(() => {
    window.electronAPI?.setAgentWorking?.(!!sse.isAgentWorking);
  }, [sse.isAgentWorking]);

  // --- Context Value (memoized to prevent unnecessary consumer re-renders) ---
  const value: WorkspaceContextType = useMemo(() => ({
    sessionId: session.sessionId,
    sessionTitle: session.sessionTitle,
    folderPath: session.folderPath,
    folderName: session.folderName,
    isInitializing: session.isInitializing,
    // Default unknown (null = not yet probed) to true so consumers don't flash
    // the "Unable to reach server" banner during the boot window before onopen.
    isConnected: sse.isConnected ?? true,
    isFolderConnected: session.isFolderConnected,
    reconnectState: sse.reconnectState,
    reconnectAttempt: sse.reconnectAttempt,
    maxReconnectAttempts: sse.maxReconnectAttempts,
    manualReconnect: sse.manualReconnect,
    isAgentWorking: sessionScopedIsAgentWorking,
    isCancelling,
    streamingText: sse.streamingText,
    currentMessageId: sse.currentMessageId,
    toolEvents: sse.toolEvents,
    fileDiffs: sse.fileDiffs,
    contextUsage: sse.contextUsage,
    sessionCost: sse.sessionCost,
    thinkingSteps: sse.thinkingSteps,
    messages: session.messages,
    isLoading: session.isLoading,
    isResuming: session.isResuming,
    workspaceMode,
    setWorkspaceMode,
    bashMode,
    setBashMode,
    bashApproval: sse.bashApproval,
    respondBashApproval,
    selectedMcpIds: selectedMcpIdsState,
    toggleSelectedMcp,
    clearSelectedMcps,
    selectedModel,
    setSelectedModel,
    availableProviders,
    refreshProviders,
    notifyProvidersChanged,
    selectedImageModel,
    setSelectedImageModel,
    connectFolder,
    disconnectFolder,
    sendMessage,
    cancelGeneration,
    clearToolEvents: sse.clearToolEvents,
    clearFileDiffs: sse.clearFileDiffs,
    saveScrollPosition: store.saveScrollPosition,
    getScrollPosition: store.getScrollPosition,
    getScrollAnchor: store.getScrollAnchor,
    loadSession: session.loadSession,
    showApiKeyError,
    showWorkspaceToast,
    error: combinedError,
    clearError,
    overlayMessage,
    dismissOverlayMessage,
  }), [
    session.sessionId, session.sessionTitle, session.folderPath, session.folderName,
    session.isInitializing, session.isFolderConnected, session.messages,
    session.isLoading, session.isResuming, session.loadSession,
    sse.isConnected, sse.reconnectState, sse.reconnectAttempt, sse.maxReconnectAttempts,
    sse.manualReconnect, sse.streamingText, sse.currentMessageId, sse.toolEvents,
    sse.fileDiffs, sse.contextUsage, sse.thinkingSteps, sse.clearToolEvents, sse.clearFileDiffs,
    sessionScopedIsAgentWorking, isCancelling, workspaceMode, setWorkspaceMode,
    bashMode, setBashMode, sse.bashApproval, respondBashApproval,
    selectedMcpIdsState, toggleSelectedMcp, clearSelectedMcps,
    selectedModel, setSelectedModel, availableProviders, refreshProviders,
    selectedImageModel, setSelectedImageModel, connectFolder, disconnectFolder,
    sendMessage, cancelGeneration, store.saveScrollPosition, store.getScrollPosition, store.getScrollAnchor,
    showApiKeyError, showWorkspaceToast, combinedError, clearError,
    overlayMessage, dismissOverlayMessage,
  ]);

  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';
  // No backdrop-filter on this channel-error banner: in glass the OS material
  // (macOS vibrancy / Win11 acrylic) already blurs behind it, and mounting a
  // new blur layer on top of it re-rasters the whole window's blur stack for a
  // frame (visible flicker when the banner appears). Translucent bg is enough
  // to read as glass. Solid mode had no blur here, so it's unaffected.
  const CHANNEL_LABELS: Record<string, string> = {
    whatsapp: 'WhatsApp',
    telegram: 'Telegram',
    discord: 'Discord',
  };
  const channelLabel = sse.channelError ? (CHANNEL_LABELS[sse.channelError.channel] ?? 'Channel') : '';

  return (
    <WorkspaceContext.Provider value={value}>
      <RouteInfoContext.Provider value={setRouteInfo}>
        {children}
        {/* Desktop only: top-center toasts. In the overlay these (plus workspace
            errors) funnel into the single OverlayStatusBanner in the cluster, at
            the same spot/style as the Live Assist "Marking your screen" line. */}
        {!isOverlayMode && apiKeyError && <ApiKeyToast onClose={() => setApiKeyError(null)} />}
        {!isOverlayMode && workspaceToast && (
          <WorkspaceToast
            kind={workspaceToast.kind}
            message={workspaceToast.message}
            onClose={() => setWorkspaceToast(null)}
          />
        )}
      </RouteInfoContext.Provider>
      {sse.channelError && createPortal(
        <div
          className="fixed top-0 left-0 right-0 z-50 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in"
          role="alert"
        >
          <div
            className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
            style={{
              backgroundColor: isGlass
                ? 'rgba(127, 29, 29, 0.22)'
                : (isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)'),
              border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
              borderRadius: 10,
              color: isDark ? '#fca5a5' : '#e07070',
            }}
          >
            <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
            </svg>
            <span>{channelLabel}: {sse.channelError.message}</span>
            <button
              onClick={sse.clearChannelError}
              className="ml-auto opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
              aria-label="Dismiss"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>,
        document.body,
      )}
    </WorkspaceContext.Provider>
  );
};

// --- Hook ---

export const useWorkspace = (): WorkspaceContextType => {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
};
