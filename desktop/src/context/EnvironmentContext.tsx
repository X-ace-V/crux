/** Controls the side panel (files / logs), sidebar expansion, overlay mode, and artifact display.
 *
 *  Panel state (isOpen / computerTab / artifacts) is held PER SESSION in an
 *  internal Map so opening the panel in chat A doesn't bleed into chat B.
 *  A bridge below WorkspaceProvider (see MainLayout) pushes the active sessionId
 *  into this context whenever the chat session changes; we save the current
 *  React state under the outgoing sessionId and load the new sessionId's
 *  snapshot (or fall back to closed/files/null defaults). */

import { createContext, useContext, useState, useCallback, useEffect, useRef, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { ArtifactFile } from '../types/chat';

export type ComputerTab = 'files' | 'diffs';

interface PanelState {
  isOpen: boolean;
  computerTab: ComputerTab;
  artifacts: ArtifactFile[] | null;
}

interface EnvironmentContextType {
  isOpen: boolean;
  toggleEnvironment: () => void;
  toggleFiles: () => void;
  toggleDiffs: () => void;
  openEnvironment: () => void;
  openFilesPanel: () => void;
  closeSidePanel: () => void;
  artifacts: ArtifactFile[] | null;
  openComputerWithArtifacts: (artifacts: ArtifactFile[]) => void;
  isSidebarExpanded: boolean;
  setSidebarExpanded: (expanded: boolean) => void;
  isOverlayMode: boolean;
  setOverlayMode: (enabled: boolean, payload?: { sessionId?: string | null }) => void;
  computerTab: ComputerTab;
  setComputerTab: (tab: ComputerTab) => void;
  // Bridge from WorkspaceContext — push the active sessionId so panel state
  // can be saved/restored per chat. EnvironmentProvider wraps WorkspaceProvider
  // so we can't pull this in here directly.
  setActiveSessionId: (sessionId: string | null) => void;
}

const EnvironmentContext = createContext<EnvironmentContextType | undefined>(undefined);

const DEFAULT_PANEL_STATE: PanelState = {
  isOpen: false,
  computerTab: 'files',
  artifacts: null,
};

export const EnvironmentProvider = ({ children, initialOverlay = false }: { children: ReactNode; initialOverlay?: boolean }) => {
  const [isOpen, setIsOpen] = useState(DEFAULT_PANEL_STATE.isOpen);
  const [artifacts, setArtifacts] = useState<ArtifactFile[] | null>(DEFAULT_PANEL_STATE.artifacts);
  const [computerTab, setComputerTab] = useState<ComputerTab>(DEFAULT_PANEL_STATE.computerTab);
  // Persisted across restarts so the sidebar reopens in the user's last state
  // (main window only — the overlay has no sidebar).
  const [isSidebarExpanded, setSidebarExpanded] = useState(
    () => !initialOverlay && localStorage.getItem('crux:sidebarExpanded') === 'true',
  );
  const [isOverlayMode, setOverlayModeState] = useState(initialOverlay);

  useEffect(() => {
    if (initialOverlay) return;
    try { localStorage.setItem('crux:sidebarExpanded', String(isSidebarExpanded)); } catch { /* ignore */ }
  }, [isSidebarExpanded, initialOverlay]);

  // Per-session panel state. Keyed by sessionId; the active session's slot is
  // mirrored into the React state above so consumers can read it directly.
  const sessionStateMap = useRef<Map<string, PanelState>>(new Map());
  const activeSessionIdRef = useRef<string | null>(null);

  // Mirror current React state into the active session's map slot on every
  // change. Without this, toggling the panel wouldn't be saved until a
  // session switch — and the first switch would lose those changes.
  useEffect(() => {
    if (activeSessionIdRef.current) {
      sessionStateMap.current.set(activeSessionIdRef.current, { isOpen, computerTab, artifacts });
    }
  }, [isOpen, computerTab, artifacts]);

  const setActiveSessionId = useCallback((newId: string | null) => {
    if (activeSessionIdRef.current === newId) return;

    // Save the outgoing session's current state. The mirror effect above
    // also covers this, but explicitly saving here protects against the
    // case where a toggle and a session switch happen in the same tick.
    if (activeSessionIdRef.current) {
      sessionStateMap.current.set(activeSessionIdRef.current, { isOpen, computerTab, artifacts });
    }

    activeSessionIdRef.current = newId;

    const next = newId ? sessionStateMap.current.get(newId) ?? DEFAULT_PANEL_STATE : DEFAULT_PANEL_STATE;
    setIsOpen(next.isOpen);
    setComputerTab(next.computerTab);
    setArtifacts(next.artifacts);
  }, [isOpen, computerTab, artifacts]);

  // Sync overlay state with Electron so the native window updates (click-through, always-on-top)
  const setOverlayMode = useCallback((enabled: boolean, payload?: { sessionId?: string | null }) => {
    // The dedicated overlay window (initialOverlay) IS the overlay — its mode
    // never changes for its own renderer. "Switch to desktop" from inside it is
    // a hand-off: the IPC hides this window and shows the desktop one. Flipping
    // local state here would stick (the window is hidden, not destroyed, and
    // no overlay-mode-changed is ever sent back to it), so the next summon
    // would render desktop-only surfaces (WorkspaceToast/ApiKeyToast) on top
    // of the overlay's own status banner — duplicate toasts.
    if (!initialOverlay) setOverlayModeState(enabled);
    window.electronAPI?.setOverlayMode?.(enabled, payload);
  }, [initialOverlay]);

  // Electron main process can also push overlay changes (e.g. hotkey toggle)
  useEffect(() => {
    if (initialOverlay) return; // overlay window's mode is pinned true
    const cleanup = window.electronAPI?.onOverlayModeChanged?.((enabled) => {
      setOverlayModeState(enabled);
    });
    return () => { cleanup?.(); };
  }, [initialOverlay]);

  const toggleEnvironment = useCallback(() => {
    setIsOpen(prev => !prev);
  }, []);

  const toggleFiles = useCallback(() => {
    if (isOpen && computerTab === 'files') {
      setIsOpen(false);
    } else {
      setComputerTab('files');
      setIsOpen(true);
    }
  }, [isOpen, computerTab]);

  const toggleDiffs = useCallback(() => {
    if (isOpen && computerTab === 'diffs') {
      setIsOpen(false);
    } else {
      setComputerTab('diffs');
      setIsOpen(true);
    }
  }, [isOpen, computerTab]);

  const openEnvironment = useCallback(() => {
    setIsOpen(true);
  }, []);

  const openFilesPanel = useCallback(() => {
    setComputerTab('files');
    setIsOpen(true);
  }, []);

  const openComputerWithArtifacts = useCallback((newArtifacts: ArtifactFile[]) => {
    setArtifacts(newArtifacts);
    setIsOpen(true);
  }, []);

  const closeSidePanel = useCallback(() => {
    setIsOpen(false);
    setArtifacts(null);
  }, []);

  return (
    <EnvironmentContext.Provider value={useMemo(() => ({
      isOpen,
      toggleEnvironment,
      toggleFiles,
      toggleDiffs,
      openEnvironment,
      openFilesPanel,
      closeSidePanel,
      artifacts,
      openComputerWithArtifacts,
      isSidebarExpanded,
      setSidebarExpanded,
      isOverlayMode,
      setOverlayMode,
      computerTab,
      setComputerTab,
      setActiveSessionId,
    }), [isOpen, toggleEnvironment, toggleFiles, toggleDiffs, openEnvironment, openFilesPanel,
         closeSidePanel, artifacts, openComputerWithArtifacts, isSidebarExpanded, setSidebarExpanded,
         isOverlayMode, setOverlayMode, computerTab, setComputerTab, setActiveSessionId])}>
      {children}
    </EnvironmentContext.Provider>
  );
};

export const useEnvironment = () => {
  const context = useContext(EnvironmentContext);
  if (!context) {
    throw new Error('useEnvironment must be used within an EnvironmentProvider');
  }
  return context;
};
