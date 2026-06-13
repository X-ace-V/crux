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
import { endSessionApi } from '../api/workspaceApi';

export interface Tab {
  id: string;
  sessionId: string | null;
  title: string;
  type?: 'chat' | 'settings';
}

// Module-scoped cache of every session title we've ever seen this window.
//
// Why this exists: when the user chats in the overlay window, the backend
// generates a session title and broadcasts a `session_updated` SSE event to
// every connected client — including this (hidden) desktop window. The desktop
// window's SSE handler dispatches a `session-title-updated` window event,
// which TabSessionBridge listens for and forwards to `updateTabTitle(sessionId, ...)`.
//
// At that moment, the desktop's blank tab still has `sessionId: null` (the
// overlay created the session, the desktop hasn't bound it yet), so
// `updateTabTitle` finds no matching tab and the update is silently dropped.
// A few moments later — when the user exits the overlay — the IPC
// `overlay-session-update` triggers `navigate('/c/<sessionId>')`, which causes
// TabSessionBridge to bind the blank tab to the new sessionId via
// `updateTabSession`. By then the title event is long gone, so the tab stays
// stuck on "New Chat" forever even though the sidebar (which had the session
// row pre-populated from /api/sessions) shows the correct title.
//
// The cache decouples the two events: every `session-title-updated` event
// writes to the cache regardless of whether a matching tab exists. When a tab
// is later created or bound to that sessionId, it pulls the title from the
// cache. Lookup is synchronous, no network, no React state churn.
const sessionTitleCache = new Map<string, string>();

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

  const dispatchBeforeTabDeactivate = useCallback(() => {
    if (!activeTabId) return;
    window.dispatchEvent(new CustomEvent('workspace-before-tab-deactivate', {
      detail: { tabId: activeTabId },
    }));
  }, [activeTabId]);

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
    dispatchBeforeTabDeactivate();
    // Prefer a cached title for this sessionId over the caller's placeholder
    // (typically "New Chat" from TabSessionBridge). This is what makes the
    // overlay→desktop title sync work — by the time we get here the cache has
    // already been populated by the desktop window's SSE handler.
    const cachedTitle = sessionId ? sessionTitleCache.get(sessionId) : undefined;
    const newTab: Tab = {
      id: generateTabId(),
      sessionId: sessionId || null,
      title: cachedTitle || title || 'New Chat',
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    navigateToTab(newTab);
    return newTab.id;
  }, [dispatchBeforeTabDeactivate, navigateToTab]);

  const closeTab = useCallback((tabId: string) => {
    // End the backend session outside the updater (updaters must be pure in strict mode)
    const closing = tabs.find((t) => t.id === tabId);
    if (tabId === activeTabId) {
      dispatchBeforeTabDeactivate();
    }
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
  }, [tabs, activeTabId, navigate, dispatchBeforeTabDeactivate]);

  const switchTab = useCallback((tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab || tabId === activeTabId) return;
    dispatchBeforeTabDeactivate();
    setActiveTabId(tabId);
    navigateToTab(tab);
  }, [tabs, activeTabId, navigateToTab, dispatchBeforeTabDeactivate]);

  const updateTabSession = useCallback((tabId: string, sessionId: string) => {
    // Backfill the title from the cache when binding a blank tab to a real
    // sessionId. Without this, a tab bound after the title event already fired
    // (the overlay-return path) would stay on its placeholder forever.
    const cachedTitle = sessionTitleCache.get(sessionId);
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? { ...t, sessionId, title: cachedTitle ?? t.title }
          : t,
      ),
    );
  }, []);

  const updateTabTitle = useCallback((sessionIdOrTabId: string, title: string) => {
    // Keep the cache canonical for any future bind that runs after this call.
    sessionTitleCache.set(sessionIdOrTabId, title);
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
      if (existing.id !== activeTabId) {
        dispatchBeforeTabDeactivate();
      }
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
    dispatchBeforeTabDeactivate();
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    navigate(`/settings/${subTab}`);
  }, [tabs, navigate, activeTabId, dispatchBeforeTabDeactivate]);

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
      // Forward/back navigated a settings or empty tab into a chat. Pull the
      // title from the cache so the tab doesn't stay stuck on its placeholder
      // when it inherits a session that was created/titled in another window.
      if (active && (active.type === 'settings' || !active.sessionId)) {
        const cachedTitle = sessionTitleCache.get(urlSessionId);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === active.id
              ? {
                  ...t,
                  type: undefined,
                  sessionId: urlSessionId,
                  title: cachedTitle ?? (active.title === 'New Chat' ? 'New Chat' : active.title),
                }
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
    window.addEventListener('workspace-new-tab', handler);
    return () => window.removeEventListener('workspace-new-tab', handler);
  }, [addTab]);

  // Provider-level cache writer: every session-title-updated event populates
  // sessionTitleCache, REGARDLESS of whether a tab currently exists for that
  // sessionId. TabSessionBridge has its own listener that updates an existing
  // tab in place; this listener exists so the title isn't lost when no tab
  // matches yet (the overlay-creates-session → desktop-binds-tab-later race).
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId && detail?.title) {
        sessionTitleCache.set(detail.sessionId, detail.title);
      }
    };
    window.addEventListener('session-title-updated', handler);
    return () => window.removeEventListener('session-title-updated', handler);
  }, []);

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
