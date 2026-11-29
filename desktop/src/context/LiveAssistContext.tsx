// src/context/LiveAssistContext.tsx
// Wraps useLiveAssist in a context so every overlay component can read state
// + call start/stop without prop-drilling. Also gives us a single mount point
// to attach cross-cutting listeners later (cost meter, trigger engine wiring).

import { createContext, useContext, type ReactNode } from 'react';
import { useLiveAssist, type UseLiveAssistReturn } from '../hooks/useLiveAssist';

const LiveAssistContext = createContext<UseLiveAssistReturn | null>(null);

export const LiveAssistProvider = ({ children }: { children: ReactNode }) => {
  const value = useLiveAssist();
  return <LiveAssistContext.Provider value={value}>{children}</LiveAssistContext.Provider>;
};

export const useLiveAssistContext = (): UseLiveAssistReturn => {
  const ctx = useContext(LiveAssistContext);
  if (!ctx) {
    throw new Error('useLiveAssistContext must be used within a LiveAssistProvider');
  }
  return ctx;
};

// Safe variant for components that want to render even if the provider isn't
// mounted (e.g., the main-window variant of a shared component). Returns null
// instead of throwing so callers can render a fallback.
export const useLiveAssistContextOptional = (): UseLiveAssistReturn | null => {
  return useContext(LiveAssistContext);
};
