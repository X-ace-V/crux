/** Controls the side panel (files / logs), sidebar expansion, overlay mode, and artifact display. */

import { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { ArtifactFile } from '../types/chat';

export type ComputerTab = 'files' | 'diffs';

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
}

const EnvironmentContext = createContext<EnvironmentContextType | undefined>(undefined);

export const EnvironmentProvider = ({ children, initialOverlay = false }: { children: ReactNode; initialOverlay?: boolean }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [artifacts, setArtifacts] = useState<ArtifactFile[] | null>(null);
  const [isSidebarExpanded, setSidebarExpanded] = useState(false);
  const [isOverlayMode, setOverlayModeState] = useState(initialOverlay);
  const [computerTab, setComputerTab] = useState<ComputerTab>('files');

  // Sync overlay state with Electron so the native window updates (click-through, always-on-top)
  const setOverlayMode = useCallback((enabled: boolean, payload?: { sessionId?: string | null }) => {
    setOverlayModeState(enabled);
    window.electronAPI?.setOverlayMode?.(enabled, payload);
  }, []);

  // Electron main process can also push overlay changes (e.g. hotkey toggle)
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlayModeChanged?.((enabled) => {
      setOverlayModeState(enabled);
    });
    return () => { cleanup?.(); };
  }, []);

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
    }), [isOpen, toggleEnvironment, toggleFiles, toggleDiffs, openEnvironment, openFilesPanel,
         closeSidePanel, artifacts, openComputerWithArtifacts, isSidebarExpanded, setSidebarExpanded,
         isOverlayMode, setOverlayMode, computerTab, setComputerTab])}>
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
