/**
 * Browser-style tab management — tracks open tabs (chat + settings),
 * syncs with URL routing, and cleans up backend sessions on close.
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
import { useNavigate, useLocation } from 'react-router-dom';
import { endSessionApi } from '../api/coworkApi';

export interface Tab {
  id: string;
  sessionId: string | null;
  title: string;
  type?: 'chat' | 'settings';
}

interface TabContextType {
  tabs: Tab[];
  activeTabId: string;
  addTab: (sessionId?: string | null, title?: string) => string;
  closeTab: (tabId: string) => void;
  switchTab: (tabId: string) => void;
  updateTabSession: (tabId: string, sessionId: string) => void;
  updateTabTitle: (sessionIdOrTabId: string, title: string) => void;
  getActiveTab: () => Tab | undefined;
  openSettingsTab: (subTab?: string) => void;
}

const TabContext = createContext<TabContextType | null>(null);

function generateTabId(): string {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const TabProvider = ({ children }: { children: ReactNode }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const isInitialMount = useRef(true);

  // Bootstrap: create a tab for whatever the URL already points to on first load
  useEffect(() => {
    if (!isInitialMount.current) return;
    isInitialMount.current = false;

    const chatMatch = location.pathname.match(/^\/c\/(.+)$/);
    if (chatMatch) {
      const urlSessionId = chatMatch[1];
      const newTab: Tab = { id: generateTabId(), sessionId: urlSessionId, title: 'New Chat' };
      setTabs([newTab]);
      setActiveTabId(newTab.id);
    }

    const settingsMatch = location.pathname.match(/^\/settings(?:\/(.+))?$/);
    if (settingsMatch) {
      const subTab = settingsMatch[1] || 'general';
      const label = subTab.charAt(0).toUpperCase() + subTab.slice(1);
      const newTab: Tab = { id: generateTabId(), sessionId: subTab, title: `Settings - ${label}`, type: 'settings' };
      setTabs([newTab]);
      setActiveTabId(newTab.id);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const navigateToTab = useCallback((tab: Tab) => {
    if (tab.type === 'settings') {
      navigate(`/settings/${tab.sessionId || 'general'}`);
    } else if (tab.sessionId) {
      navigate(`/c/${tab.sessionId}`);
    } else {
      navigate('/');
    }
  }, [navigate]);

  const addTab = useCallback((sessionId?: string | null, title?: string): string => {
    const newTab: Tab = {
      id: generateTabId(),
      sessionId: sessionId || null,
      title: title || 'New Chat',
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    navigateToTab(newTab);
    return newTab.id;
  }, [navigateToTab]);

  const closeTab = useCallback((tabId: string) => {
    // End the backend session outside the updater (updaters must be pure in strict mode)
    const closing = tabs.find((t) => t.id === tabId);
    if (closing?.sessionId && closing.type !== 'settings') {
      endSessionApi(closing.sessionId);
    }

    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return prev;

      const next = prev.filter((t) => t.id !== tabId);

      if (tabId === activeTabId) {
        if (next.length === 0) {
          setActiveTabId('');
          setTimeout(() => navigate('/'), 0);
          return [];
        }
        // Prefer the tab to the right; fall back to the left
        const newActiveIdx = Math.min(idx, next.length - 1);
        const newActive = next[newActiveIdx];
        setActiveTabId(newActive.id);
        setTimeout(() => {
          if (newActive.type === 'settings') {
            navigate(`/settings/${newActive.sessionId || 'general'}`);
          } else if (newActive.sessionId) {
            navigate(`/c/${newActive.sessionId}`);
          } else {
            navigate('/');
          }
        }, 0);
      }

      return next;
    });
  }, [tabs, activeTabId, navigate]);

  const switchTab = useCallback((tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab || tabId === activeTabId) return;
    setActiveTabId(tabId);
    navigateToTab(tab);
  }, [tabs, activeTabId, navigateToTab]);

  const updateTabSession = useCallback((tabId: string, sessionId: string) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, sessionId } : t))
    );
  }, []);

  const updateTabTitle = useCallback((sessionIdOrTabId: string, title: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === sessionIdOrTabId || t.sessionId === sessionIdOrTabId) {
          return { ...t, title };
        }
        return t;
      })
    );
  }, []);

  const getActiveTab = useCallback((): Tab | undefined => {
    return tabs.find((t) => t.id === activeTabId);
  }, [tabs, activeTabId]);

  const openSettingsTab = useCallback((subTab: string = 'general') => {
    // Reuse existing settings tab if one is already open
    const existing = tabs.find((t) => t.type === 'settings');
    if (existing) {
      setActiveTabId(existing.id);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === existing.id
            ? { ...t, sessionId: subTab, title: `Settings - ${subTab.charAt(0).toUpperCase() + subTab.slice(1)}` }
            : t
        )
      );
      navigate(`/settings/${subTab}`);
      return;
    }

    // No existing settings tab — create one
    const label = subTab.charAt(0).toUpperCase() + subTab.slice(1);
    const newTab: Tab = {
      id: generateTabId(),
      sessionId: subTab,
      title: `Settings - ${label}`,
      type: 'settings',
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    navigate(`/settings/${subTab}`);
  }, [tabs, navigate]);

  // Sync activeTabId when the URL changes externally (back/forward, sidebar clicks)
  useEffect(() => {
    if (tabs.length === 0) return;

    const path = location.pathname;
    const active = tabs.find((t) => t.id === activeTabId);

    const chatMatch = path.match(/^\/c\/(.+)$/);
    if (chatMatch) {
      const urlSessionId = chatMatch[1];
      const matching = tabs.find((t) => t.type !== 'settings' && t.sessionId === urlSessionId);
      if (matching && matching.id !== activeTabId) {
        setActiveTabId(matching.id);
      }
      // Forward/back navigated a settings or empty tab into a chat
      if (active && (active.type === 'settings' || !active.sessionId)) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === active.id
              ? { ...t, type: undefined, sessionId: urlSessionId, title: active.title === 'New Chat' ? 'New Chat' : active.title }
              : t
          )
        );
      }
      return;
    }

    const settingsMatch = path.match(/^\/settings(?:\/(.+))?$/);
    if (settingsMatch) {
      const subTab = settingsMatch[1] || 'general';
      const matching = tabs.find((t) => t.type === 'settings');
      if (matching && matching.id !== activeTabId) {
        setActiveTabId(matching.id);
      }
      // Forward/back navigated a non-settings tab into settings
      if (active && active.type !== 'settings') {
        const label = subTab.charAt(0).toUpperCase() + subTab.slice(1);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === active.id
              ? { ...t, type: 'settings', sessionId: subTab, title: `Settings - ${label}` }
              : t
          )
        );
      }
      return;
    }

    if (path === '/') {
      const matching = tabs.find((t) => t.type !== 'settings' && !t.sessionId);
      if (matching && matching.id !== activeTabId) {
        setActiveTabId(matching.id);
      }
      // Back button navigated a settings/chat tab to home
      if (active && (active.type === 'settings' || active.sessionId)) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === active.id
              ? { ...t, type: undefined, sessionId: null, title: 'New Chat' }
              : t
          )
        );
      }
    }
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for "new tab" events dispatched by the sidebar or title bar +
  useEffect(() => {
    const handler = () => {
      addTab(null, 'New Chat');
    };
    window.addEventListener('cowork-new-tab', handler);
    return () => window.removeEventListener('cowork-new-tab', handler);
  }, [addTab]);

  return (
    <TabContext.Provider
      value={useMemo(() => ({
        tabs,
        activeTabId,
        addTab,
        closeTab,
        switchTab,
        updateTabSession,
        updateTabTitle,
        getActiveTab,
        openSettingsTab,
      }), [tabs, activeTabId, addTab, closeTab, switchTab, updateTabSession, updateTabTitle, getActiveTab, openSettingsTab])}
    >
      {children}
    </TabContext.Provider>
  );
};

export const useTabs = (): TabContextType => {
  const ctx = useContext(TabContext);
  if (!ctx) throw new Error('useTabs must be used within a TabProvider');
  return ctx;
};
