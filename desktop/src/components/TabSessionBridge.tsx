import { useEffect, useRef, memo} from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTabs } from '../context/TabContext';

/**
 * Bridges TabContext and WorkspaceContext — ensures every active session has a
 * corresponding tab, and keeps tab titles in sync via custom events rather
 * than shared context (which races during rapid tab switching).
 */
const TabSessionBridge = () => {
  const { sessionId } = useWorkspace();
  const { tabs, getActiveTab, addTab, updateTabSession, updateTabTitle, activeTabId } = useTabs();
  const prevSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sessionId) {
      prevSessionIdRef.current = null;
      return;
    }

    if (sessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = sessionId;

      // Already open in a tab (e.g. clicked from sidebar history)
      const existingTab = tabs.find((t) => t.sessionId === sessionId);
      if (existingTab) return;

      // First-ever session — bootstrap the initial tab
      if (tabs.length === 0) {
        addTab(sessionId, 'New Chat');
        return;
      }

      // Blank tab waiting for a session — claim it (skip settings tabs)
      const activeTab = getActiveTab();
      if (activeTab && !activeTab.sessionId && activeTab.type !== 'settings') {
        updateTabSession(activeTab.id, sessionId);
        return;
      }
    }
  }, [sessionId, tabs, activeTabId, getActiveTab, addTab, updateTabSession]);

  // Title sync uses events (not shared context) so each update carries its own
  // sessionId+title pair — prevents cross-contamination during rapid tab switching.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId && detail?.title) {
        updateTabTitle(detail.sessionId, detail.title);
      }
    };
    window.addEventListener('session-title-updated', handler);
    return () => window.removeEventListener('session-title-updated', handler);
  }, [updateTabTitle]);

  return null;
};

export default memo(TabSessionBridge);
