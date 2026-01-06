import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import type { SearchLog } from '../types/chat';

type PanelView = 'computer' | 'thoughts';

interface EnvironmentContextType {
  isOpen: boolean;
  panelView: PanelView;
  thoughtLogs: SearchLog[] | null;
  toggleEnvironment: () => void; // Default computer toggle
  openThoughts: (logs: SearchLog[]) => void;
  closeSidePanel: () => void;
}

const EnvironmentContext = createContext<EnvironmentContextType | undefined>(undefined);

export const EnvironmentProvider = ({ children }: { children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [panelView, setPanelView] = useState<PanelView>('computer');
  const [thoughtLogs, setThoughtLogs] = useState<SearchLog[] | null>(null);

  const toggleEnvironment = () => {
    // If open and looking at thoughts, switch to computer. 
    // If open and looking at computer, close.
    // If closed, open computer.
    if (isOpen && panelView === 'thoughts') {
        setPanelView('computer');
    } else {
        setPanelView('computer');
        setIsOpen(prev => !prev);
    }
  };

  const openThoughts = (logs: SearchLog[]) => {
    setThoughtLogs(logs);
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