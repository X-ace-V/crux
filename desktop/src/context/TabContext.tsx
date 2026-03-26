import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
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

  // On initial mount, if URL has a session, create a tab for it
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
    // End the backend session OUTSIDE the state updater to avoid double-fire
    // in React strict mode (updaters must be pure).
    const closing = tabs.find((t) => t.id === tabId);
    if (closing?.sessionId && closing.type !== 'settings') {
      endSessionApi(closing.sessionId);
    }

    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return prev;

      const next = prev.filter((t) => t.id !== tabId);

      // If closing the active tab, switch to adjacent or go to empty state
      if (tabId === activeTabId) {
        if (next.length === 0) {
          // Last tab closed — go to empty state (no tabs)
          setActiveTabId('');
          setTimeout(() => navigate('/'), 0);
          return [];
        }
        // Prefer the tab to the right, else left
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
    // If a settings tab already exists, switch to it and update its route
    const existing = tabs.find((t) => t.type === 'settings');
    if (existing) {
      setActiveTabId(existing.id);
      // Update the sessionId field to reflect the sub-tab for navigation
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

    // Create a new settings tab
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

  // Sync activeTabId when the URL changes externally (back/forward buttons, sidebar links, etc.)
  useEffect(() => {
    // Skip initial mount — handled by the dedicated initialiser above
    if (tabs.length === 0) return;

    const path = location.pathname;

    // Match chat routes: /c/:sessionId
    const chatMatch = path.match(/^\/c\/(.+)$/);
    if (chatMatch) {
      const urlSessionId = chatMatch[1];
      const matching = tabs.find((t) => t.type !== 'settings' && t.sessionId === urlSessionId);
      if (matching && matching.id !== activeTabId) {
        setActiveTabId(matching.id);
      }
      return;
    }

    // Match settings routes: /settings/:subTab?
    const settingsMatch = path.match(/^\/settings(?:\/(.+))?$/);
    if (settingsMatch) {
      const matching = tabs.find((t) => t.type === 'settings');
      if (matching && matching.id !== activeTabId) {
        setActiveTabId(matching.id);
      }
      return;
    }

    // Root path (/) — match a blank chat tab (no sessionId)
    if (path === '/') {
      const matching = tabs.find((t) => t.type !== 'settings' && !t.sessionId);
      if (matching && matching.id !== activeTabId) {
        setActiveTabId(matching.id);
      }
    }
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for cowork-new-tab event (from sidebar New Chat or title bar +)
  useEffect(() => {
    const handler = () => {
      addTab(null, 'New Chat');
    };
    window.addEventListener('cowork-new-tab', handler);
    return () => window.removeEventListener('cowork-new-tab', handler);
  }, [addTab]);

  return (
    <TabContext.Provider
      value={{
        tabs,
        activeTabId,
        addTab,
        closeTab,
        switchTab,
        updateTabSession,
        updateTabTitle,
        getActiveTab,
        openSettingsTab,
      }}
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
