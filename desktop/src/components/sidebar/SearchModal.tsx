import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useTabs } from '../../context/TabContext';
import { fetchSessions } from '../../api/coworkApi';
import type { ChatSessionSummary } from '../../types/cowork';

import ChatWhite from '../../assets/chat-white.svg';
import ChatBlack from '../../assets/chat-black.svg';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import SearchWhite from '../../assets/search-white.svg';
import SearchBlack from '../../assets/search-black.svg';

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 300;

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SearchModal = ({ isOpen, onClose }: SearchModalProps) => {
  const { theme } = useTheme();
  const { tabs, switchTab, addTab } = useTabs();
  const isDark = theme === 'dark';

  const chatIcon = isDark ? ChatWhite : ChatBlack;
  const closeIcon = isDark ? PlusWhite : PlusBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  const [query, setQuery] = useState('');
  // Cached base list (no search filter) — persists across open/close
  const [cachedSessions, setCachedSessions] = useState<ChatSessionSummary[]>([]);
  const [cachedCursor, setCachedCursor] = useState<string | null>(null);
  const [cachedHasMore, setCachedHasMore] = useState(false);
  // Active display list (may be filtered by search)
  const [displaySessions, setDisplaySessions] = useState<ChatSessionSummary[]>([]);
  const [displayCursor, setDisplayCursor] = useState<string | null>(null);
  const [displayHasMore, setDisplayHasMore] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasFetchedRef = useRef(false);

  // Auto-focus input when modal opens; only reset query + hover on close
  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => inputRef.current?.focus(), 50);
      // If never fetched, load the initial page
      if (!hasFetchedRef.current) {
        hasFetchedRef.current = true;
        loadInitialPage();
      } else {
        // Reuse cached data
        setDisplaySessions(cachedSessions);
        setDisplayCursor(cachedCursor);
        setDisplayHasMore(cachedHasMore);
      }
      return () => clearTimeout(t);
    } else {
      setQuery('');
      setHoveredId(null);
    }
  }, [isOpen]);

  // Listen for new chats and title updates to keep cache in sync
  useEffect(() => {
    const handleNewChat = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId) {
        const newSession: ChatSessionSummary = {
          id: detail.sessionId,
          title: detail.title || 'New conversation',
          mode: 'sandbox',
          folderPath: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messageCount: 0,
        };
        setCachedSessions(prev => {
          if (prev.find(s => s.id === detail.sessionId)) return prev;
          return [newSession, ...prev];
        });
        setDisplaySessions(prev => {
          if (prev.find(s => s.id === detail.sessionId)) return prev;
          return [newSession, ...prev];
        });
      }
    };

    const handleTitleUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId && detail?.title) {
        const updater = (prev: ChatSessionSummary[]) =>
          prev.map(s => s.id === detail.sessionId ? { ...s, title: detail.title } : s);
        setCachedSessions(updater);
        setDisplaySessions(updater);
      }
    };

    window.addEventListener('new-chat-created', handleNewChat);
    window.addEventListener('session-title-updated', handleTitleUpdate);
    return () => {
      window.removeEventListener('new-chat-created', handleNewChat);
      window.removeEventListener('session-title-updated', handleTitleUpdate);
    };
  }, []);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const loadInitialPage = async () => {
    setIsLoading(true);
    try {
      const result = await fetchSessions(PAGE_SIZE);
      setCachedSessions(result.sessions);
      setCachedCursor(result.nextCursor);
      setCachedHasMore(result.hasMore);
      setDisplaySessions(result.sessions);
      setDisplayCursor(result.nextCursor);
      setDisplayHasMore(result.hasMore);
    } catch (err) {
      console.error('Search fetch error:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // Load more pages (works for both cached and search modes)
  const loadMore = useCallback(async (searchTerm: string, cursor: string) => {
    setIsLoadingMore(true);
    try {
      const result = await fetchSessions(PAGE_SIZE, cursor, searchTerm || undefined);
      const append = (prev: ChatSessionSummary[]) => [...prev, ...result.sessions];

      if (!searchTerm) {
        setCachedSessions(append);
        setCachedCursor(result.nextCursor);
        setCachedHasMore(result.hasMore);
      }
      setDisplaySessions(append);
      setDisplayCursor(result.nextCursor);
      setDisplayHasMore(result.hasMore);
    } catch (err) {
      console.error('Search fetch error:', err);
    } finally {
      setIsLoadingMore(false);
    }
  }, []);

  // Debounced search — only fires API when query is non-empty; empty restores cache
  useEffect(() => {
    if (!isOpen) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!query) {
      // Restore cached data immediately
      setDisplaySessions(cachedSessions);
      setDisplayCursor(cachedCursor);
      setDisplayHasMore(cachedHasMore);
      return;
    }

    debounceRef.current = setTimeout(async () => {
      setIsLoading(true);
      try {
        const result = await fetchSessions(PAGE_SIZE, undefined, query);
        setDisplaySessions(result.sessions);
        setDisplayCursor(result.nextCursor);
        setDisplayHasMore(result.hasMore);
      } catch (err) {
        console.error('Search fetch error:', err);
      } finally {
        setIsLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, isOpen, cachedSessions, cachedCursor, cachedHasMore]);

  // IntersectionObserver for infinite scroll
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !isOpen) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && displayHasMore && !isLoadingMore && displayCursor) {
          loadMore(query, displayCursor);
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [displayHasMore, isLoadingMore, displayCursor, query, isOpen, loadMore]);

  const handleSessionClick = (session: ChatSessionSummary) => {
    const existingTab = tabs.find((t) => t.sessionId === session.id);
    if (existingTab) {
      switchTab(existingTab.id);
    } else {
      addTab(session.id, session.title || 'New conversation');
    }
    onClose();
  };

  const handleOverlayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onClose();
  };

  const handleModalClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center"
      onMouseDown={handleOverlayClick}
    >
      <div
        onMouseDown={handleModalClick}
        className="
          relative z-10 flex flex-col
          w-[94%] max-w-[680px] h-[55vh]
          bg-white dark:bg-[#1a1a1a]
          border border-gray-200 dark:border-white/10
          rounded-2xl shadow-2xl
          font-family-satoshi overflow-hidden
        "
      >
        {/* Search header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200 dark:border-white/10">
          <img src={searchIcon} alt="Search" className="w-5 h-5 opacity-50 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats....."
            className="
              flex-1 bg-transparent outline-none
              text-sm text-gray-900 dark:text-white
              placeholder-gray-400 dark:placeholder-gray-500
            "
          />
          <button
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            className="shrink-0 p-1.5 rounded-lg cursor-pointer transition-colors hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
          >
            <img
              src={closeIcon}
              alt="Close"
              className="w-4 h-4 rotate-45"
            />
          </button>
        </div>

        {/* Results list */}
        <div className="flex-1 overflow-y-auto custom-scrollbar px-4 py-3">
          {isLoading ? (
            <div className="flex flex-col gap-2">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="h-11 rounded-xl bg-[#e8e8e8] dark:bg-[#222222] overflow-hidden relative">
                  <div className="absolute inset-0 shimmer" />
                </div>
              ))}
            </div>
          ) : displaySessions.length === 0 ? (
            <div className="text-sm text-gray-500 dark:text-gray-400 text-center py-10">
              {query ? 'No chats found' : 'No chats yet'}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {displaySessions.map((session) => {
                const isHovered = hoveredId === session.id;
                const hasPreview = !!session.firstMessage;

                return (
                  <div
                    key={session.id}
                    onClick={() => handleSessionClick(session)}
                    onMouseEnter={() => setHoveredId(session.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    className="
                      flex items-start gap-3 px-4 rounded-xl cursor-pointer
                      transition-colors duration-150
                      bg-gray-100 dark:bg-accent-dark-tint
                      hover:bg-accent-hover dark:hover:bg-accent-dark-hover
                    "
                    style={{
                      paddingTop: '12px',
                      paddingBottom: '12px',
                    }}
                  >
                    <img src={chatIcon} alt="" className="w-5 h-5 mt-0.5 shrink-0 opacity-60" />
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-medium text-gray-900 dark:text-white truncate block">
                        {session.title || 'New conversation'}
                      </span>
                      <div
                        className="overflow-hidden transition-[grid-template-rows] duration-200 ease-out grid"
                        style={{
                          gridTemplateRows: isHovered && hasPreview ? '1fr' : '0fr',
                        }}
                      >
                        <div className="min-h-0 overflow-hidden">
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5 truncate">
                            {session.firstMessage}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={sentinelRef} className="h-1" />
              {isLoadingMore && (
                <div className="flex justify-center py-2">
                  <div className="w-4 h-4 border-2 border-gray-300 dark:border-gray-600 border-t-gray-600 dark:border-t-gray-300 rounded-full animate-spin" />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SearchModal;
