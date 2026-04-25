/** Horizontally scrollable tab bar — renders Chrome-style tabs with a "new tab" button. */

import { useRef, useCallback, memo} from 'react';
import ChromeTab from './ChromeTab';
import { useTabs } from '../../context/TabContext';
import plusWhite from '../../assets/plus-white.svg';

const TabStrip = () => {
  const { tabs, activeTabId, addTab, closeTab, switchTab } = useTabs();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Convert vertical scroll to horizontal so the mouse wheel navigates tabs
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

  // Needed to suppress separators adjacent to the active tab
  const activeIdx = tabs.findIndex((t) => t.id === activeTabId);

  return (
    <div
      className="flex items-center h-full gap-0.5 min-w-0"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        className="flex items-center overflow-x-auto no-scrollbar h-full gap-0.5 min-w-0"
      >
        {tabs.map((tab, idx) => {
          // Hide separator next to the active tab so it blends visually
          const showLeftSeparator = idx > 0 && idx !== activeIdx && idx !== activeIdx + 1;

          return (
            <ChromeTab
              key={tab.id}
              title={tab.title}
              isActive={tab.id === activeTabId}
              showLeftSeparator={showLeftSeparator}
              onClick={() => switchTab(tab.id)}
              onClose={(e) => handleCloseTab(e, tab.id)}
            />
          );
        })}
      </div>

      <div className="w-px h-3.5 bg-black/10 dark:bg-white/12 shrink-0" />

      <button
        onClick={handleNewTab}
        className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-dark-input transition-colors shrink-0 cursor-pointer"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        title="New tab"
      >
        <img
          src={plusWhite}
          alt="New Tab"
          className="w-3.5 h-3.5 opacity-50 invert dark:invert-0"
        />
      </button>
    </div>
  );
};

export default memo(TabStrip);
