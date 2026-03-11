import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import type { ReactNode } from 'react';
import type { ThinkingStep } from '../types/chat';
import type { ArtifactFile } from '../types/chat';

type PanelView = 'computer' | 'thoughts';
export type ComputerTab = 'files' | 'logs';

interface EnvironmentContextType {
  isOpen: boolean;
  panelView: PanelView;
  thoughtLogs: ThinkingStep[] | null;
  toggleEnvironment: () => void;
  openEnvironment: () => void;
  openFilesPanel: () => void;
  openThoughts: (steps: ThinkingStep[]) => void;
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
  const [panelView, setPanelView] = useState<PanelView>('computer');
  const [thoughtLogs, setThoughtLogs] = useState<ThinkingStep[] | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactFile[] | null>(null);
  const [isSidebarExpanded, setSidebarExpanded] = useState(false);
  const [isOverlayMode, setOverlayModeState] = useState(initialOverlay);
  const [computerTab, setComputerTab] = useState<ComputerTab>('files');

  // Wrapper that also tells Electron to change OS window state
  const setOverlayMode = useCallback((enabled: boolean, payload?: { sessionId?: string | null }) => {
    setOverlayModeState(enabled);
    window.electronAPI?.setOverlayMode?.(enabled, payload);
  }, []);

  // Listen for Electron main process pushing overlay mode changes
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlayModeChanged?.((enabled) => {
      setOverlayModeState(enabled);
    });
    return () => { cleanup?.(); };
  }, []);

  const toggleEnvironment = useCallback(() => {
    if (isOpen && panelView === 'thoughts') {
      setPanelView('computer');
    } else {
      setPanelView('computer');
      setIsOpen(prev => !prev);
    }
  }, [isOpen, panelView]);

  const openEnvironment = useCallback(() => {
    setPanelView('computer');
    setIsOpen(true);
  }, []);

  const openFilesPanel = useCallback(() => {
    setComputerTab('files');
    setPanelView('computer');
    setIsOpen(true);
  }, []);

  const openThoughts = useCallback((steps: ThinkingStep[]) => {
    setThoughtLogs(steps);
    setPanelView('thoughts');
    setIsOpen(true);
  }, []);

  const openComputerWithArtifacts = useCallback((newArtifacts: ArtifactFile[]) => {
    setArtifacts(newArtifacts);
    setThoughtLogs(null);
    setPanelView('computer');
    setIsOpen(true);
  }, []);

  const closeSidePanel = useCallback(() => {
    setIsOpen(false);
    setThoughtLogs(null);
    setArtifacts(null);
  }, []);

  return (
    <EnvironmentContext.Provider value={{
      isOpen,
      panelView,
      thoughtLogs,
      toggleEnvironment,
      openEnvironment,
      openFilesPanel,
      openThoughts,
      closeSidePanel,
      artifacts,
      openComputerWithArtifacts,
      isSidebarExpanded,
      setSidebarExpanded,
      isOverlayMode,
      setOverlayMode,
      computerTab,
      setComputerTab,
    }}>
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
