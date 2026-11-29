import { useState, useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import { usePairing } from '../context/PairingContext';
import { useBackendStatus } from '../context/BackendStatusContext';
import ChatHistory from './ChatHistory';
import ModelPicker from './ModelPicker';

export default function TopBar() {
  const { startNewChat } = useChat();
  const { theme, toggleTheme } = useTheme();
  const { unpair } = usePairing();
  const { online } = useBackendStatus();
  const isDark = theme === 'dark';
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  return (
    <>
      <div className="flex items-center justify-between px-3 pt-2 pb-1">
        {/* Left: model picker. The wrapper must always render — ModelPicker
            returns null when the backend is down (no engines), and with a
            single flex child justify-between would shove the action icons to
            the LEFT edge, hanging the right-anchored menu off the panel. */}
        <div className="flex items-center min-w-0">
          <ModelPicker />
        </div>

        {/* Right: actions */}
        <div className="flex items-center gap-1">
        {/* New chat */}
        <button
          onClick={startNewChat}
          className="p-1.5 rounded-full hover:bg-accent-tint dark:hover:bg-dark-circle-bg transition-colors cursor-pointer"
          title="New chat"
        >
          <img
            src={isDark ? '/assets/new-chat-white.svg' : '/assets/new-chat-black.svg'}
            alt="New chat"
            className="w-5 h-5"
          />
        </button>

        {/* 3-dots menu */}
        <div ref={menuRef} className="relative">
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="p-1.5 rounded-full hover:bg-accent-tint dark:hover:bg-dark-circle-bg transition-colors cursor-pointer"
            title="Menu"
          >
            <img
              src={isDark ? '/assets/3-dots-white.svg' : '/assets/3-dots-black.svg'}
              alt="Menu"
              className="w-5 h-5"
            />
          </button>

          {menuOpen && (
            <div className="absolute top-full right-0 mt-1 w-44 rounded-xl shadow-lg border border-light-stroke dark:border-dark-stroke bg-light-input dark:bg-dark-input animate-fade-in z-50 py-1.5 px-1.5">
              {/* Desktop app connection status — separated by spacing, not a
                  hairline: a 1px line renders inconsistently (doubles) at
                  fractional Windows display scaling, so it looked thicker than
                  the others no matter the class. */}
              <div className="w-full flex items-center justify-between px-2 py-1 mb-1 text-xs font-satoshi text-light-text-primary dark:text-white">
                <span>Desktop app</span>
                <span className="flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      online === true ? 'bg-green-500' : online === false ? 'bg-red-500' : 'bg-gray-400'
                    }`}
                  />
                  <span
                    className={
                      online === true
                        ? 'text-green-600 dark:text-green-400'
                        : online === false
                          ? 'text-red-500'
                          : 'text-light-text-secondary dark:text-dark-text-secondary'
                    }
                  >
                    {online === true ? 'Connected' : online === false ? 'Disconnected' : 'Checking...'}
                  </span>
                </span>
              </div>

              {/* Chats */}
              <button
                onClick={() => {
                  setMenuOpen(false);
                  setHistoryOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-xs font-satoshi hover:bg-accent-tint dark:hover:bg-accent-dark-tint transition-colors cursor-pointer text-light-text-primary dark:text-white"
              >
                <img
                  src={isDark ? '/assets/chat-white.svg' : '/assets/chat-black.svg'}
                  alt=""
                  className="w-4 h-4"
                />
                Chats
              </button>

              {/* Dark mode toggle */}
              <button
                onClick={() => {
                  toggleTheme();
                  setMenuOpen(false);
                }}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs font-satoshi hover:bg-accent-tint dark:hover:bg-accent-dark-tint transition-colors cursor-pointer text-light-text-primary dark:text-white"
              >
                <span>Dark Mode</span>
                <div
                  className={`w-9 h-5 rounded-full relative transition-colors ${
                    isDark ? 'bg-white' : 'bg-light-stroke'
                  }`}
                >
                  <div
                    className={`absolute top-0.5 w-4 h-4 rounded-full shadow transition-transform ${
                      isDark ? 'translate-x-[18px] bg-dark-input' : 'translate-x-0.5 bg-white'
                    }`}
                  />
                </div>
              </button>

              {/* Divider */}
              <div className="h-px bg-light-stroke/50 dark:bg-dark-stroke/50 my-1" />

              {/* Log out */}
              <button
                onClick={() => {
                  setMenuOpen(false);
                  void unpair();
                }}
                className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-xs font-satoshi hover:bg-red-100 dark:hover:bg-red-500/10 transition-colors cursor-pointer text-red-500"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                Disconnect
              </button>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Chat history overlay */}
      <ChatHistory open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </>
  );
}
