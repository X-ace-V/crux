/**
 * Bottom terminal panel. Spans the content area (chat + computer panel, not the
 * sidebar) and pushes them up; capped at 50% of the content height. The tab bar
 * reuses the app's Chrome-style tabs (ChromeTab + crx-* classes) so it matches
 * the title-bar tabs exactly. All terminal tabs for the active chat stay mounted
 * (hidden when inactive) so switching is instant and scrollback is preserved.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import ChromeTab from '../tabs/ChromeTab';
import XTerminal from './XTerminal';
import { useTerminal } from '../../context/TerminalContext';
import { useTheme } from '../../context/ThemeContext';
import plusWhite from '../../assets/plus-white.svg';

const MIN_HEIGHT = 120;

const TerminalPanel = () => {
  const { tabs, activeId, isOpen, height, addTab, closeTab, switchTab, setTabTitle, close, setHeight, ptyId } = useTerminal();
  const panelRef = useRef<HTMLDivElement>(null);
  const { surface } = useTheme();
  const glass = surface === 'glass';
  const bridgeReady = !!window.electronAPI?.terminal;

  // Mount collapsed, then expand on the next frame so the very first open
  // animates (a height set at mount-time wouldn't transition).
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // In Glass mode everything is transparent so the OS acrylic shows through
  // exactly like the chat shell (the terminal text sits on the same frost);
  // otherwise solid terminal-matched backgrounds.
  const panelBg = glass ? 'bg-transparent' : 'bg-[#FAF9F5] dark:bg-[#141414]';
  const bodyBg = panelBg;

  const onDragStart = useCallback((e: React.MouseEvent) => {
    const parent = panelRef.current?.parentElement;
    const max = parent ? parent.clientHeight * 0.5 : 400; // hard cap: 50% of content area
    const startY = e.clientY;
    const startH = height;
    const move = (ev: MouseEvent) =>
      setHeight(Math.min(max, Math.max(MIN_HEIGHT, startH + (startY - ev.clientY))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.style.cursor = '';
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    document.body.style.cursor = 'row-resize';
    e.preventDefault();
  }, [height, setHeight]);

  // Kept mounted while tabs exist (even when hidden) so open/close can animate
  // the height — shells keep running regardless. Collapsed = height 0.
  if (tabs.length === 0) return null;

  return (
    <div
      ref={panelRef}
      style={{ height: isOpen && entered ? height : 0, maxHeight: '50%' }}
      className={`shrink-0 flex flex-col overflow-hidden border-t border-black/10 dark:border-white/10 transition-[height] duration-300 ease-out ${panelBg} ${
        isOpen ? '' : 'border-t-0'
      }`}
    >
      {/* Drag handle */}
      <div
        onMouseDown={onDragStart}
        className="h-1 shrink-0 cursor-row-resize hover:bg-black/15 dark:hover:bg-white/15 transition-colors"
        title="Drag to resize"
      />

      {/* Tab bar — same components/classes as the title-bar tabs. The track
          (crx-strip) hugs its content instead of stretching, matching the
          title bar; a spacer pushes the hide button to the far right. */}
      <div className="shrink-0 flex items-center pr-1">
        <div className="crx-strip" style={{ flex: '0 0 auto' }}>
          <div className="crx-tabs no-scrollbar overflow-x-auto" role="tablist" aria-label="Terminal tabs" style={{ flex: '0 1 auto' }}>
            {tabs.map((tab) => (
              <ChromeTab
                key={tab.id}
                title={tab.title}
                isActive={tab.id === activeId}
                isWorking={false}
                onClick={() => switchTab(tab.id)}
                onClose={(e) => { e.stopPropagation(); closeTab(tab.id); }}
              />
            ))}
          </div>

          <button className="crx-newtab" onClick={addTab} title="New terminal" aria-label="New terminal">
            <img src={plusWhite} alt="" className="w-3.5 h-3.5 opacity-50 invert dark:invert-0" />
          </button>
        </div>

        <div className="flex-1" />

        {/* Hide panel — a rotated plus = cross, matching the tab close glyph. */}
        <button
          onClick={close}
          title="Hide terminal"
          aria-label="Hide terminal"
          className="w-9 h-9 shrink-0 flex items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <img
            src={plusWhite}
            alt=""
            className="w-4 h-4 opacity-60 invert dark:invert-0"
            style={{ transform: 'rotate(45deg)' }}
          />
        </button>
      </div>

      {/* Body */}
      <div className={`flex-1 relative overflow-hidden ${bodyBg}`}>
        {!bridgeReady ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center px-4 text-light-text-secondary dark:text-dark-text-secondary">
            <span className="text-sm">Terminal isn’t connected to the app yet.</span>
            <span className="text-xs opacity-70">Fully quit and relaunch the desktop app (the Electron process must restart).</span>
          </div>
        ) : (
          tabs.map((tab) => (
            <div
              key={tab.id}
              className="absolute inset-0 pl-2 pt-1.5"
              style={{ display: tab.id === activeId ? 'block' : 'none' }}
            >
              <XTerminal
                ptyId={ptyId(tab.id)}
                isActive={tab.id === activeId}
                onTitle={(title) => setTabTitle(tab.id, title)}
              />
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default TerminalPanel;
