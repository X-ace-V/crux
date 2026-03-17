import { useEffect, useRef } from 'react';
import { useCowork } from '../context/CoworkContext';
import { useTabs } from '../context/TabContext';

/**
 * Bridges TabContext and CoworkContext:
 * 1. When a session starts (first message sent), creates the first tab if none exist
 * 2. When a sessionId is assigned to a blank tab, associates them
 * 3. When session title updates via event, updates the corresponding tab title
 */
const TabSessionBridge = () => {
  const { sessionId } = useCowork();
  const { tabs, getActiveTab, addTab, updateTabSession, updateTabTitle, activeTabId } = useTabs();
  const prevSessionIdRef = useRef<string | null>(null);

  // When sessionId changes — create tab if needed or associate with active blank tab
  useEffect(() => {
    if (!sessionId) {
      prevSessionIdRef.current = null;
      return;
    }

    if (sessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = sessionId;

      // Check if a tab already has this session (e.g., opened from sidebar history)
      const existingTab = tabs.find((t) => t.sessionId === sessionId);
      if (existingTab) return;

      // No tabs at all — create the first tab for this new session
      if (tabs.length === 0) {
        addTab(sessionId, 'New Chat');
        return;
      }

      // Active tab has no session yet — associate it (but not settings tabs)
      const activeTab = getActiveTab();
      if (activeTab && !activeTab.sessionId && activeTab.type !== 'settings') {
        updateTabSession(activeTab.id, sessionId);
        return;
      }
    }
  }, [sessionId, tabs, activeTabId, getActiveTab, addTab, updateTabSession]);

  // Listen for session-title-updated events to update ALL tabs in real-time.
  // This is the ONLY mechanism for updating tab titles — it carries sessionId + title
  // atomically in the event detail, preventing cross-contamination between tabs
  // that can happen when reading from the shared CoworkContext during rapid switching.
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

export default TabSessionBridge;
