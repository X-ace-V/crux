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

export interface Tab {
  id: string;
  sessionId: string | null;
  title: string;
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
}

const TabContext = createContext<TabContextType | null>(null);

const STORAGE_KEY = 'crux_tabs';
const ACTIVE_TAB_KEY = 'crux_active_tab';

function generateTabId(): string {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function loadTabs(): Tab[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Tab[];
      // Only restore tabs that have a sessionId (skip blank "New Chat" tabs)
      const valid = parsed.filter((t) => t.id && t.sessionId);
      if (valid.length > 0) return valid;
    }
  } catch {
    // Corrupted data — start fresh
  }
  return [];
}

function loadActiveTabId(): string {
  try {
    return localStorage.getItem(ACTIVE_TAB_KEY) || '';
  } catch {
    return '';
  }
}

export const TabProvider = ({ children }: { children: ReactNode }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [tabs, setTabs] = useState<Tab[]>(loadTabs);
  const [activeTabId, setActiveTabId] = useState<string>(() => loadActiveTabId());
  const isInitialMount = useRef(true);

  // Persist tabs to localStorage (for within-session use only, cleared on restart)
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs));
  }, [tabs]);

  useEffect(() => {
    localStorage.setItem(ACTIVE_TAB_KEY, activeTabId);
  }, [activeTabId]);

  // On initial mount, sync URL to tabs and navigate to the active tab
  useEffect(() => {
    if (!isInitialMount.current) return;
    isInitialMount.current = false;

    const match = location.pathname.match(/^\/c\/(.+)$/);

    if (match) {
      // URL has a session — make sure it has a tab
      const urlSessionId = match[1];
      const existingTab = tabs.find((t) => t.sessionId === urlSessionId);
      if (existingTab) {
        setActiveTabId(existingTab.id);
      } else {
        const newTab: Tab = { id: generateTabId(), sessionId: urlSessionId, title: 'New Chat' };
        setTabs((prev) => [...prev, newTab]);
        setActiveTabId(newTab.id);
      }
    } else if (tabs.length > 0 && activeTabId) {
      // No URL session but we have persisted tabs — navigate to the active one
      const active = tabs.find((t) => t.id === activeTabId);
      if (active?.sessionId) {
        navigate(`/c/${active.sessionId}`, { replace: true });
      }
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const navigateToTab = useCallback((tab: Tab) => {
    if (tab.sessionId) {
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
          if (newActive.sessionId) {
            navigate(`/c/${newActive.sessionId}`);
          } else {
            navigate('/');
          }
        }, 0);
      }

      return next;
    });
  }, [activeTabId, navigate]);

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
