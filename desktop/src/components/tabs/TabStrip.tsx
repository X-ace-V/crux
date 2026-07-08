import { useRef, useCallback, useEffect, useState, memo } from 'react';
import ChromeTab from './ChromeTab';
import { useTabs } from '../../context/TabContext';
import { useBilling } from '../../context/BillingContext';
import plusWhite from '../../assets/plus-white.svg';
import {
  SESSION_BUSY_CHANGED_EVENT,
  getSessionBusySnapshot,
} from '../../utils/sessionBusyEvents';

const TabStrip = () => {
  const { tabs, activeTabId, addTab, closeTab, switchTab } = useTabs();
  const { isPaid, isLoading: isBillingLoading } = useBilling();
  const isUnpaid = !isBillingLoading && !isPaid;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [busyBySessionId, setBusyBySessionId] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const handleBusyChange = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string; isBusy?: boolean }>).detail;
      if (!detail?.sessionId) return;
      setBusyBySessionId((prev) => ({
        ...prev,
        [detail.sessionId!]: !!detail.isBusy,
      }));
    };

    window.addEventListener(SESSION_BUSY_CHANGED_EVENT, handleBusyChange);
    return () => window.removeEventListener(SESSION_BUSY_CHANGED_EVENT, handleBusyChange);
  }, []);

  useEffect(() => {
    setBusyBySessionId((prev) => {
      const next = { ...prev };
      for (const tab of tabs) {
        if (tab.sessionId && getSessionBusySnapshot(tab.sessionId)) {
          next[tab.sessionId] = true;
        }
      }
      return next;
    });
  }, [tabs]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (scrollRef.current) {
      e.preventDefault();
      scrollRef.current.scrollLeft += e.deltaY;
    }
  }, []);

  const handleNewTab = () => {
    addTab(null, 'New Chat');
  };

  const handleCloseTab = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    e.preventDefault();
    closeTab(tabId);
  };

  if (tabs.length === 0) return null;

  return (
    <div className="crx-strip">
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        className="crx-tabs no-scrollbar overflow-x-auto"
        role="tablist"
        aria-label="Open tabs"
      >
        {tabs.map((tab) => (
          <ChromeTab
            key={tab.id}
            title={tab.title}
            isActive={tab.id === activeTabId}
            isWorking={tab.type !== 'settings' && !!tab.sessionId && !!busyBySessionId[tab.sessionId]}
            onClick={() => switchTab(tab.id)}
            onClose={(e) => handleCloseTab(e, tab.id)}
          />
        ))}
      </div>

      {!isUnpaid && (
        <button
          className="crx-newtab"
          onClick={handleNewTab}
          title="New tab"
          aria-label="New tab"
        >
          <img
            src={plusWhite}
            alt=""
            className="w-3.5 h-3.5 opacity-50 invert dark:invert-0"
          />
        </button>
      )}
    </div>
  );
};

export default memo(TabStrip);
