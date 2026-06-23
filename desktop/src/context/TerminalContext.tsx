/**
 * Per-chat terminal state: which terminal tabs exist, which is active, whether
 * the bottom panel is open, and its height. All keyed by sessionId so chat A's
 * terminals never bleed into chat B.
 *
 * The live shell processes live in the Electron main process (see
 * terminal-manager.js) and keep running across chat switches — this context only
 * tracks the UI/tab metadata. The PTY id for a tab is `${sessionId}::${tab.id}`.
 */

import { createContext, useContext, useState, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useWorkspace } from './WorkspaceContext';

export interface TerminalTab {
  id: string;
  title: string;
}

interface SessionTerminalState {
  tabs: TerminalTab[];
  activeId: string | null;
  isOpen: boolean;
  height: number;
}

interface TerminalContextType {
  sessionId: string | null;
  tabs: TerminalTab[];
  activeId: string | null;
  isOpen: boolean;
  height: number;
  /** Full PTY id for a tab in the current session. */
  ptyId: (tabId: string) => string;
  toggle: () => void;
  close: () => void;
  addTab: () => void;
  closeTab: (tabId: string) => void;
  switchTab: (tabId: string) => void;
  setTabTitle: (tabId: string, title: string) => void;
  setHeight: (height: number) => void;
}

const TerminalContext = createContext<TerminalContextType | undefined>(undefined);

const DEFAULT_TERMINAL_HEIGHT = 300;
const MIN_TERMINAL_HEIGHT = 120;

const EMPTY: SessionTerminalState = { tabs: [], activeId: null, isOpen: false, height: DEFAULT_TERMINAL_HEIGHT };

let tabCounter = 0;

export const TerminalProvider = ({ children }: { children: ReactNode }) => {
  const { sessionId } = useWorkspace();
  const [bySession, setBySession] = useState<Record<string, SessionTerminalState>>({});

  const current = (sessionId && bySession[sessionId]) || EMPTY;

  // Mutate the current session's slot via an updater, leaving other chats untouched.
  const updateCurrent = useCallback(
    (fn: (prev: SessionTerminalState) => SessionTerminalState) => {
      if (!sessionId) return;
      setBySession((prev) => ({
        ...prev,
        [sessionId]: fn(prev[sessionId] || EMPTY),
      }));
    },
    [sessionId],
  );

  const ptyId = useCallback((tabId: string) => `${sessionId}::${tabId}`, [sessionId]);

  const addTab = useCallback(() => {
    updateCurrent((prev) => {
      const id = `t${++tabCounter}`;
      const title = `Terminal ${prev.tabs.length + 1}`;
      return { ...prev, tabs: [...prev.tabs, { id, title }], activeId: id, isOpen: true };
    });
  }, [updateCurrent]);

  const toggle = useCallback(() => {
    if (!sessionId) return;
    const state = bySession[sessionId];
    // First open with no tabs yet → spin one up. Otherwise flip visibility.
    if (!state || state.tabs.length === 0) {
      addTab();
    } else {
      updateCurrent((prev) => ({ ...prev, isOpen: !prev.isOpen }));
    }
  }, [sessionId, bySession, addTab, updateCurrent]);

  const close = useCallback(() => {
    updateCurrent((prev) => ({ ...prev, isOpen: false }));
  }, [updateCurrent]);

  const closeTab = useCallback(
    (tabId: string) => {
      if (sessionId) window.electronAPI?.terminal?.kill(`${sessionId}::${tabId}`);
      updateCurrent((prev) => {
        const idx = prev.tabs.findIndex((t) => t.id === tabId);
        const tabs = prev.tabs.filter((t) => t.id !== tabId);
        let activeId = prev.activeId;
        if (prev.activeId === tabId) {
          // Fall to the neighbour, mirroring browser tab-close behaviour.
          const next = tabs[idx] || tabs[idx - 1] || null;
          activeId = next ? next.id : null;
        }
        return { ...prev, tabs, activeId, isOpen: tabs.length > 0 ? prev.isOpen : false };
      });
    },
    [sessionId, updateCurrent],
  );

  const switchTab = useCallback(
    (tabId: string) => updateCurrent((prev) => ({ ...prev, activeId: tabId })),
    [updateCurrent],
  );

  const setTabTitle = useCallback(
    (tabId: string, title: string) =>
      updateCurrent((prev) => ({
        ...prev,
        tabs: prev.tabs.map((t) => (t.id === tabId ? { ...t, title } : t)),
      })),
    [updateCurrent],
  );

  const setHeight = useCallback(
    (height: number) => updateCurrent((prev) => ({ ...prev, height: Math.max(MIN_TERMINAL_HEIGHT, height) })),
    [updateCurrent],
  );

  const value = useMemo<TerminalContextType>(
    () => ({
      sessionId: sessionId ?? null,
      tabs: current.tabs,
      activeId: current.activeId,
      isOpen: current.isOpen,
      height: current.height,
      ptyId,
      toggle,
      close,
      addTab,
      closeTab,
      switchTab,
      setTabTitle,
      setHeight,
    }),
    [sessionId, current, ptyId, toggle, close, addTab, closeTab, switchTab, setTabTitle, setHeight],
  );

  return <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>;
};

export const useTerminal = () => {
  const ctx = useContext(TerminalContext);
  if (!ctx) throw new Error('useTerminal must be used within a TerminalProvider');
  return ctx;
};
