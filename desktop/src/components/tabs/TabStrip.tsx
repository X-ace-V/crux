import { useRef, useCallback } from 'react';
import ChromeTab from './ChromeTab';
import { useTabs } from '../../context/TabContext';
import plusWhite from '../../assets/plus-white.svg';

const TabStrip = () => {
  const { tabs, activeTabId, addTab, closeTab, switchTab } = useTabs();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Horizontal scroll with mouse wheel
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

  // Don't render anything when there are no tabs
  if (tabs.length === 0) return null;

  // Figure out which tabs should show left separator
  const activeIdx = tabs.findIndex((t) => t.id === activeTabId);

  return (
    <div
      className="flex items-end h-full"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      {/* Scrollable tab container — only takes the width of its tabs */}
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        className="flex items-end overflow-x-auto no-scrollbar h-full"
      >
        {tabs.map((tab, idx) => {
          // Show separator if: not first, not active, previous is not active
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

      {/* + New tab button — sits right after the last tab */}
      <button
        onClick={handleNewTab}
        className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-white/[0.08] transition-colors shrink-0 ml-1 mb-0.5 cursor-pointer"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        title="New tab"
      >
        <img
          src={plusWhite}
          alt="New Tab"
          className="w-3.5 h-3.5 opacity-40 hover:opacity-80 transition-opacity"
        />
      </button>
    </div>
  );
};

export default TabStrip;
