import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import type { ThinkingStep } from '../types/chat';
import type { Citation } from '../components/chat/citations/CitationParser';

type PanelView = 'computer' | 'thoughts' | 'citations';

interface EnvironmentContextType {
  isOpen: boolean;
  panelView: PanelView;
  thoughtLogs: ThinkingStep[] | null;
  toggleEnvironment: () => void;
  openThoughts: (steps: ThinkingStep[]) => void;
  closeSidePanel: () => void;
  citationLogs: Citation[] | null;
  openCitations: (citations: Citation[]) => void;
}

const EnvironmentContext = createContext<EnvironmentContextType | undefined>(undefined);

export const EnvironmentProvider = ({ children }: { children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [panelView, setPanelView] = useState<PanelView>('computer');
  const [thoughtLogs, setThoughtLogs] = useState<ThinkingStep[] | null>
  (null);
  const [citationLogs, setCitationLogs] = useState<Citation[] | null>(null);

  const toggleEnvironment = () => {
    if (isOpen && panelView === 'thoughts') {
      setPanelView('computer');
    } else {
      setPanelView('computer');
      setIsOpen(prev => !prev);
    }
  };

  const openThoughts = (steps: ThinkingStep[]) => {
    setThoughtLogs(steps);
    setCitationLogs(null);
    setPanelView('thoughts');
    setIsOpen(true);
  };

  const openCitations = (citations: Citation[]) => {
    setCitationLogs(citations);
    setThoughtLogs(null);
    setPanelView('citations');
    setIsOpen(true);
  };

  const closeSidePanel = () => {
    setIsOpen(false);
    setThoughtLogs(null);
    setCitationLogs(null);
  };

  return (
    <EnvironmentContext.Provider value={{
      isOpen,
      panelView,
      thoughtLogs,
      toggleEnvironment,
      openThoughts,
      closeSidePanel,
      citationLogs,
      openCitations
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