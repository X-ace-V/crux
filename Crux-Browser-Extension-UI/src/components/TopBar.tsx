import { useState, useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import ChatHistory from './ChatHistory';
import ModelPicker from './ModelPicker';

export default function TopBar() {
  const { startNewChat } = useChat();
  const { theme, toggleTheme } = useTheme();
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
        {/* Left: model picker */}
        <ModelPicker />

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
                      isDark ? 'translate-x-4 bg-[#212121]' : 'translate-x-0.5 bg-white'
                    }`}
                  />
                </div>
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
