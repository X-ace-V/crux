import { createContext, useContext, useState } from 'react';
import type {ReactNode } from 'react';

interface EnvironmentContextType {
  isOpen: boolean;
  toggleEnvironment: () => void;
  closeEnvironment: () => void;
}

const EnvironmentContext = createContext<EnvironmentContextType | undefined>(undefined);

export const EnvironmentProvider = ({ children }: { children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);

  const toggleEnvironment = () => setIsOpen(prev => !prev);
  const closeEnvironment = () => setIsOpen(false);

  return (
    <EnvironmentContext.Provider value={{ isOpen, toggleEnvironment, closeEnvironment }}>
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