/** Horizontally scrollable Chrome-style tab strip — direct port of the reference,
 *  themed via .crx-* CSS classes in index.css. Mouse-wheel scrolls the row
 *  horizontally, active-tab adjacency rules for separators are handled in CSS
 *  via :has() so this component just renders the list. */

import { useRef, useCallback, memo } from 'react';
import ChromeTab from './ChromeTab';
import { useTabs } from '../../context/TabContext';
import plusWhite from '../../assets/plus-white.svg';

const TabStrip = () => {
  const { tabs, activeTabId, addTab, closeTab, switchTab } = useTabs();
  const scrollRef = useRef<HTMLDivElement>(null);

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
            onClick={() => switchTab(tab.id)}
            onClose={(e) => handleCloseTab(e, tab.id)}
          />
        ))}
      </div>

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
    </div>
  );
};

export default memo(TabStrip);
