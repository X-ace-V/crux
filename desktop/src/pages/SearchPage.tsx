/**
 * Full-screen search modal — debounced query search over chat sessions
 * with infinite scroll, client-side cache, and live new-chat / title-update sync.
 */

import { useState, useEffect, useRef, useCallback, memo} from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useTabs } from '../context/TabContext';
import { fetchSessions, deleteSessionApi } from '../api/workspaceApi';
import FadeClip from '../components/common/FadeClip';
import type { ChatSessionSummary } from '../types/workspace';

import deleteIcon from '../assets/delete.svg';
import PlusWhite from '../assets/plus-white.svg';
import PlusBlack from '../assets/plus-black.svg';
import SearchWhite from '../assets/search-white.svg';
import SearchBlack from '../assets/search-black.svg';

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 300;

// Relative timestamp, same wording as the overlay search modal.
const formatTimeAgo = (iso: string): string => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const sec = Math.floor((Date.now() - t) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
};

const SearchPage = () => {
  const { theme } = useTheme();
  const { tabs, switchTab, addTab } = useTabs();
  const navigate = useNavigate();
  const isDark = theme === 'dark';

  const closeIcon = isDark ? PlusWhite : PlusBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  const [query, setQuery] = useState('');
  const [cachedSessions, setCachedSessions] = useState<ChatSessionSummary[]>([]);
  const [cachedCursor, setCachedCursor] = useState<string | null>(null);
  const [cachedHasMore, setCachedHasMore] = useState(false);
  const [displaySessions, setDisplaySessions] = useState<ChatSessionSummary[]>([]);
  const [displayCursor, setDisplayCursor] = useState<string | null>(null);
  const [displayHasMore, setDisplayHasMore] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatSessionSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasFetchedRef = useRef(false);

  const closeModal = useCallback(() => {
    navigate(-1);
  }, [navigate]);

  // Focus the search input and load the first page on mount
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    if (!hasFetchedRef.current) {
      hasFetchedRef.current = true;
      loadInitialPage();
    }
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget) setDeleteTarget(null);
      else closeModal();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [closeModal, deleteTarget]);

  // Keep the local cache in sync with real-time new-chat and title-update events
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

  // Debounce the query — clears to cached data when empty, fetches fresh when non-empty
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!query) {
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
  }, [query, cachedSessions, cachedCursor, cachedHasMore]);

  // Infinite scroll — triggers loadMore when the sentinel enters the viewport
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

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
  }, [displayHasMore, isLoadingMore, displayCursor, query, loadMore]);

  const handleSessionClick = (session: ChatSessionSummary) => {
    const existingTab = tabs.find((t) => t.sessionId === session.id);
    if (existingTab) {
      switchTab(existingTab.id);
    } else {
      addTab(session.id, session.title || 'New conversation');
    }
    navigate(`/c/${session.id}`);
  };

  const askDelete = useCallback((session: ChatSessionSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeleteTarget(session);
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteSessionApi(deleteTarget.id);
      const remove = (prev: ChatSessionSummary[]) => prev.filter((s) => s.id !== deleteTarget.id);
      setCachedSessions(remove);
      setDisplaySessions(remove);
      setDeleteTarget(null);
    } catch (err) {
      console.error('Search delete error:', err);
    } finally {
      setIsDeleting(false);
    }
  }, [deleteTarget]);

  const handleOverlayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    closeModal();
  };

  const handleModalClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      className="fixed inset-0 z-10000 flex items-center justify-center bg-black/10 backdrop-blur-[2px]"
      onMouseDown={handleOverlayClick}
    >
      <div
        onMouseDown={handleModalClick}
        className="
          relative z-10 flex flex-col
          w-[94%] max-w-170 h-[55vh]
          bg-white dark:bg-[#1a1a1a]
          border border-gray-200 dark:border-white/10
          rounded-2xl shadow-2xl
          font-family-satoshi overflow-hidden
        "
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200 dark:border-white/10">
          <img src={searchIcon} alt="Search" className="w-5 h-5 opacity-50 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            className="
              flex-1 bg-transparent outline-none
              text-sm text-gray-900 dark:text-white
              placeholder-gray-400 dark:placeholder-gray-500
            "
          />
          <button
            onClick={(e) => { e.stopPropagation(); closeModal(); }}
            className="shrink-0 p-1.5 rounded-full cursor-pointer transition-colors hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
          >
            <img
              src={closeIcon}
              alt="Close"
              className="w-4 h-4 rotate-45"
            />
          </button>
        </div>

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
                      flex flex-col px-4 rounded-xl cursor-pointer
                      transition-colors duration-150
                      bg-gray-100 dark:bg-accent-dark-tint
                      hover:bg-accent-hover dark:hover:bg-accent-dark-hover
                    "
                    style={{
                      paddingTop: '12px',
                      paddingBottom: '12px',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <FadeClip className="text-sm font-medium text-gray-900 dark:text-white flex-1 min-w-0">
                        {session.title || 'New conversation'}
                      </FadeClip>
                      {/* Collapsed: time at the far end. Hover: delete takes its
                          slot (no reserved width, so the time isn't pushed in). */}
                      {isHovered ? (
                        <button
                          onClick={(e) => askDelete(session, e)}
                          className="shrink-0 p-0.5 rounded hover:bg-white/10 cursor-pointer"
                          title="Delete this session"
                        >
                          <img src={deleteIcon} alt="Delete" className="w-4 h-4" />
                        </button>
                      ) : (
                        <span className="text-[11px] text-gray-400 dark:text-gray-500 shrink-0">
                          {session.mode === 'opencode' ? 'Build mode' : 'Sandbox'} · {formatTimeAgo(session.updatedAt || session.createdAt)}
                        </span>
                      )}
                    </div>
                    <div
                      className="overflow-hidden transition-[grid-template-rows] duration-200 ease-out grid"
                      style={{
                        gridTemplateRows: isHovered ? '1fr' : '0fr',
                      }}
                    >
                      {/* Expanded: prompt preview on the left, time dropped to the
                          right (under the delete icon), aligned with the prompt. */}
                      <div className="min-h-0 overflow-hidden">
                        <div className="flex items-start gap-2 mt-1.5">
                          {hasPreview && (
                            <FadeClip as="p" className="text-xs text-gray-500 dark:text-gray-400 flex-1 min-w-0">
                              {session.firstMessage}
                            </FadeClip>
                          )}
                          <span className="text-[11px] text-gray-400 dark:text-gray-500 shrink-0 ml-auto">
                            {session.mode === 'opencode' ? 'Build mode' : 'Sandbox'} · {formatTimeAgo(session.updatedAt || session.createdAt)}
                          </span>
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

      {/* Delete confirmation — matches the overlay search modal verbatim. */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-10003 flex items-center justify-center pointer-events-auto"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setDeleteTarget(null)}
          />
          <div className="
            relative z-10
            bg-[#1a1a1a]
            border border-white/10
            shadow-2xl rounded-2xl px-6 py-5
            min-w-70 max-w-85
            font-family-satoshi
          ">
            <p className="text-sm font-medium text-white mb-1 text-center font-family-satoshi">
              Delete "{deleteTarget.title || 'New conversation'}"?
            </p>
            <p className="text-xs text-gray-400 mb-5 text-center font-family-satoshi">
              This will permanently delete "{deleteTarget.title || 'New conversation'}" and all its history.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-white/15 text-white hover:bg-[#2a2a2a]"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-red-500 text-red-500 hover:bg-red-500/10"
              >
                {isDeleting ? <span className="shimmer-red">Deleting</span> : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default memo(SearchPage);
