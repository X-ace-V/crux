import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import type { ThinkingStep } from '../types/chat';

type PanelView = 'computer' | 'thoughts';

interface EnvironmentContextType {
  isOpen: boolean;
  panelView: PanelView;
  thoughtLogs: ThinkingStep[] | null;
  toggleEnvironment: () => void;
  openThoughts: (steps: ThinkingStep[]) => void;
  closeSidePanel: () => void;
}

const EnvironmentContext = createContext<EnvironmentContextType | undefined>(undefined);

export const EnvironmentProvider = ({ children }: { children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [panelView, setPanelView] = useState<PanelView>('computer');
  const [thoughtLogs, setThoughtLogs] = useState<ThinkingStep[] | null>(null);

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
    setPanelView('thoughts');
    setIsOpen(true);
  };

  const closeSidePanel = () => {
    setIsOpen(false);
    setThoughtLogs(null);
  };

  return (
    <EnvironmentContext.Provider value={{
      isOpen,
      panelView,
      thoughtLogs,
      toggleEnvironment,
      openThoughts,
      closeSidePanel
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