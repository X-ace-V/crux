import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '../context/ThemeContext';
import { useChat } from '../context/ChatContext';
import { fetchJSON } from '../lib/api';

interface SessionItem {
  id: string;
  title: string | null;
  engineName: string | null;
  messageCount: number;
  firstMessage: string | null;
  updatedAt: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
}

const PAGE_SIZE = 20;

export default function ChatHistory({ open, onClose }: Props) {
  const { theme } = useTheme();
  const { loadSession, deleteSession } = useChat();
  const isDark = theme === 'dark';

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement>(null);

  const fetchPage = useCallback(async (initial: boolean) => {
    if (initial) setIsLoading(true);
    else setIsLoadingMore(true);

    try {
      const cursor = initial ? undefined : (nextCursor ?? undefined);
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (cursor) params.set('cursor', cursor);

      const data = await fetchJSON<{
        sessions: SessionItem[];
        nextCursor: string | null;
        hasMore: boolean;
      }>('GET', `/agent/sessions?${params.toString()}`);

      if (initial) {
        setSessions(data.sessions);
      } else {
        setSessions((prev) => [...prev, ...data.sessions]);
      }
      setNextCursor(data.nextCursor ?? null);
      setHasMore(data.hasMore ?? false);
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [nextCursor]);

  // Fetch on open
  useEffect(() => {
    if (open) {
      fetchPage(true);
    } else {
      setSessions([]);
      setNextCursor(null);
      setHasMore(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Infinite scroll via IntersectionObserver
  useEffect(() => {
    if (!open || !hasMore || isLoadingMore) return;

    const el = sentinelRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
          fetchPage(false);
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, hasMore, isLoadingMore, fetchPage]);

  const handleSelect = useCallback((sessionId: string) => {
    loadSession(sessionId);
    onClose();
  }, [loadSession, onClose]);

  const handleDelete = useCallback(async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    await deleteSession(sessionId);
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
  }, [deleteSession]);

  if (!open) return null;

  return (
    <div className={`absolute inset-0 z-40 flex flex-col ${isDark ? 'bg-dark-bg' : 'bg-light-bg'}`}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-light-stroke dark:border-dark-stroke">
        <div className="flex items-center gap-2">
          <img
            src={isDark ? '/assets/chat-white.svg' : '/assets/chat-black.svg'}
            alt="Chats"
            className="w-4 h-4"
          />
          <span className="text-sm font-medium font-satoshi text-light-text-primary dark:text-white">
            Chats
          </span>
        </div>
        <button
          onClick={onClose}
          className="text-light-text-secondary dark:text-dark-text-secondary hover:opacity-70 cursor-pointer text-lg leading-none"
        >
          ×
        </button>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <span className="text-sm text-light-text-secondary dark:text-dark-text-secondary animate-text-shimmer">
              Loading...
            </span>
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex items-center justify-center py-12">
            <span className="text-sm text-light-text-secondary dark:text-dark-text-secondary">
              No conversations yet
            </span>
          </div>
        ) : (
          <>
            <div className="px-2 py-1">
              {sessions.map((session) => {
                const isHovered = hoveredId === session.id;
                const preview = session.firstMessage
                  ? session.firstMessage.length > 60
                    ? session.firstMessage.slice(0, 60) + '...'
                    : session.firstMessage
                  : null;

                return (
                  <button
                    key={session.id}
                    onClick={() => handleSelect(session.id)}
                    onMouseEnter={() => setHoveredId(session.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer relative mb-0.5 ${
                      isHovered ? 'bg-accent-tint dark:bg-[#3B3B3B]' : ''
                    }`}
                  >
                    {/* Title — always visible */}
                    <div className="text-sm font-satoshi font-medium text-light-text-primary dark:text-white truncate pr-7">
                      {session.title || 'New conversation'}
                    </div>

                    {/* First message — always visible, truncated */}
                    {preview && (
                      <div className="text-xs text-light-text-secondary dark:text-dark-text-secondary truncate mt-0.5 pr-7">
                        {preview}
                      </div>
                    )}

                    {/* Delete button — only on hover */}
                    {isHovered && (
                      <button
                        onClick={(e) => handleDelete(e, session.id)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md hover:bg-red-500/15 cursor-pointer transition-colors"
                        title="Delete"
                      >
                        <img src="/assets/delete.svg" alt="Delete" className="w-3.5 h-3.5 opacity-60" />
                      </button>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Infinite scroll sentinel */}
            {hasMore && (
              <div ref={sentinelRef} className="py-4 text-center">
                {isLoadingMore && (
                  <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary">
                    Loading more...
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
