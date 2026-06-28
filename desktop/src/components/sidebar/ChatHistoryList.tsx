import { useState, useEffect, useRef, useCallback, memo} from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'react-router-dom';
import { useTabs } from '../../context/TabContext';
import { deleteSessionApi } from '../../api/workspaceApi';
import FadeClip from '../common/FadeClip';
import api from '../../api/axiosClient';
import { channelsApi } from '../../api/channelsClient';
import deleteIcon from '../../assets/delete.svg';
import telegramIcon from '../../assets/telegram.svg';
import whatsappIcon from '../../assets/whatsapp.svg';
import discordIcon from '../../assets/discord.svg';
import emailIcon from '../../assets/email-channel.svg';
import gmailIcon from '../../assets/gmail.svg';
import outlookIcon from '../../assets/outlook.svg';
import cloudAgent from '../../assets/cloud-agent.svg';
import { useCloudStatus } from '../../hooks/useCloudStatus';
import useIsMobile from '../../hooks/useIsMobile';

interface ChatSession {
  id: string;
  title: string | null;
  mode?: 'sandbox' | 'opencode';
  created_at?: string;
  createdAt?: string;
  updatedAt?: string;
  originChannel?: 'telegram' | 'whatsapp' | 'discord' | 'email' | null;
  runtime?: 'local' | 'cloud';
}

const PAGE_SIZE = 20;

// Remote-channel origin badge. Only these render an icon; any other value (or
// null, for app-created chats) shows nothing.
const CHANNEL_ICONS: Record<string, { src: string; label: string }> = {
  telegram: { src: telegramIcon, label: 'Telegram' },
  whatsapp: { src: whatsappIcon, label: 'WhatsApp' },
  discord: { src: discordIcon, label: 'Discord' },
  email: { src: emailIcon, label: 'Email' },
};

type EmailProvider = 'gmail' | 'outlook' | 'other';

// Persist the first page so the list paints instantly on the next app launch,
// then revalidates in the background (instead of always showing the shimmer).
const SESSIONS_CACHE_KEY = 'crux:sidebar:sessions';
const readCachedSessions = (): ChatSession[] | null => {
  try {
    const raw = localStorage.getItem(SESSIONS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as ChatSession[]) : null;
  } catch {
    return null;
  }
};
const writeCachedSessions = (list: ChatSession[]) => {
  try {
    localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify(list.slice(0, PAGE_SIZE)));
  } catch {
    /* quota — non-fatal */
  }
};

const resolveChannel = (
  originChannel: ChatSession['originChannel'],
  emailProvider: EmailProvider | null,
) => {
  if (originChannel === 'email') {
    if (emailProvider === 'gmail') return { src: gmailIcon, label: 'Gmail' };
    if (emailProvider === 'outlook') return { src: outlookIcon, label: 'Outlook' };
    return CHANNEL_ICONS.email;
  }
  return originChannel ? CHANNEL_ICONS[originChannel] : undefined;
};

interface SessionRowProps {
  session: ChatSession;
  isActive: boolean;
  cloudOffline: boolean;
  emailProvider: EmailProvider | null;
  onSelect: (session: ChatSession) => void;
  onDelete: (e: React.MouseEvent, session: ChatSession) => void;
}

// Memoized so a list re-render (new chat, title patch, focus merge, cloud-status
// change) only re-renders the rows whose props actually changed. The sidebar-row
// class adds content-visibility so the browser skips off-screen rows.
const SessionRow = memo(({ session, isActive, cloudOffline, emailProvider, onSelect, onDelete }: SessionRowProps) => {
  const channel = resolveChannel(session.originChannel, emailProvider);
  const isCloud = session.runtime === 'cloud';
  return (
    <div
      onClick={() => { if (!cloudOffline) onSelect(session); }}
      title={cloudOffline ? 'Crux Cloud is offline. Start your cloud device to open this chat' : undefined}
      className={`
        sidebar-row group flex items-center text-left text-sm px-2 py-2 rounded-lg transition-colors
        ${cloudOffline
          ? 'opacity-40 cursor-not-allowed text-gray-700 dark:text-gray-300'
          : isActive
            ? 'cursor-pointer bg-accent dark:bg-accent-dark-hover text-gray-900 dark:text-white'
            : 'cursor-pointer text-gray-700 dark:text-gray-300 hover:bg-accent-hover dark:hover:bg-accent-dark-tint'
        }
      `}
    >
      <FadeClip className="flex-1 font-family-satoshi">{session.title || 'New conversation'}</FadeClip>
      {isCloud && (
        <img src={cloudAgent} alt="Cloud" title="Cloud chat" className="ml-1 shrink-0 w-4 h-4" />
      )}
      {channel && (
        <img src={channel.src} alt={channel.label} title={`Started from ${channel.label}`} className="ml-1 shrink-0 w-4 h-4" />
      )}
      {!cloudOffline && (
        <button
          onClick={(e) => onDelete(e, session)}
          className="ml-1 shrink-0 p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
          title="Delete chat"
        >
          <img src={deleteIcon} alt="Delete" className="w-4 h-4" />
        </button>
      )}
    </div>
  );
});
SessionRow.displayName = 'SessionRow';

const ChatHistoryList = ({ isExpanded }: { isExpanded: boolean }) => {
  // Seed from the persisted first page for an instant paint; skip the shimmer
  // when we already have rows to show.
  const initialCached = useRef(readCachedSessions());
  const [sessions, setSessions] = useState<ChatSession[]>(initialCached.current ?? []);
  const [isLoading, setIsLoading] = useState(initialCached.current === null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ChatSession | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const { sessionId: activeSessionId } = useParams<{ sessionId: string }>();
  const { tabs, switchTab, addTab, closeTab } = useTabs();
  const { cloudOnline, loading: cloudStatusLoading } = useCloudStatus();
  const isMobile = useIsMobile();
  const hasFetchedRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Email origin badge is provider-specific: each user has one agent mailbox,
  // so detect Gmail/Outlook from its address once (only when an email-origin
  // chat exists) and show that icon; any other provider keeps the generic one.
  const [emailProvider, setEmailProvider] = useState<'gmail' | 'outlook' | 'other' | null>(null);
  useEffect(() => {
    if (emailProvider || !sessions.some((s) => s.originChannel === 'email')) return;
    let cancelled = false;
    channelsApi.get('/channels/email/link/me')
      .then(({ data }: { data: { agentAddress?: string | null } }) => {
        if (cancelled) return;
        const domain = (data?.agentAddress?.split('@')[1] || '').toLowerCase();
        if (domain === 'gmail.com' || domain === 'googlemail.com') setEmailProvider('gmail');
        else if (['outlook.com', 'hotmail.com', 'live.com', 'msn.com'].includes(domain)) setEmailProvider('outlook');
        else setEmailProvider('other');
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [sessions, emailProvider]);

  // Fetch sessions only once on first expand (not on every toggle or route change)
  useEffect(() => {
    if (isExpanded && !hasFetchedRef.current) {
      hasFetchedRef.current = true;
      fetchSessionsPage(true);
    }
  }, [isExpanded]);

  // Keep the persisted first page roughly current (new chats, renames, deletes)
  // so the next launch paints instantly.
  useEffect(() => {
    if (sessions.length > 0) writeCachedSessions(sessions);
  }, [sessions]);

  // Listen for incremental updates instead of full refetch
  useEffect(() => {
    // When a new chat is created, prepend it to the local list
    const handleNewChat = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId) {
        setSessions(prev => {
          if (prev.find(s => s.id === detail.sessionId)) return prev;
          return [{
            id: detail.sessionId,
            title: detail.title || 'New conversation',
            created_at: new Date().toISOString(),
          }, ...prev];
        });
      }
    };

    // When a session title updates, patch it in place (no full refetch)
    const handleTitleUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId && detail?.title) {
        setSessions(prev =>
          prev.map(s => s.id === detail.sessionId ? { ...s, title: detail.title } : s)
        );
      }
    };

    window.addEventListener('new-chat-created', handleNewChat);
    window.addEventListener('session-title-updated', handleTitleUpdate);

    return () => {
      window.removeEventListener('new-chat-created', handleNewChat);
      window.removeEventListener('session-title-updated', handleTitleUpdate);
    };
  }, []);

  // Re-merge the first page when the app regains focus/visibility. Sessions
  // started on the paired cloud device (remote channels: Telegram/WhatsApp/
  // Discord/Email, or another device) only surface through the backend's cloud
  // merge — without this they'd never appear until the app restarts. Merge by id
  // so scrolled-in pages and active rows aren't clobbered.
  useEffect(() => {
    if (!isExpanded) return;
    let cancelled = false;
    const refreshFirstPage = async () => {
      try {
        const { data } = await api.get('/sessions', { params: { limit: PAGE_SIZE } });
        if (cancelled) return;
        const page = (data.sessions || []).map((s: ChatSession) => ({
          ...s,
          created_at: s.createdAt,
          title: s.title || 'New conversation',
        }));
        setSessions(prev => {
          const prevIds = new Set(prev.map(s => s.id));
          const fresh = page.filter((s: ChatSession) => !prevIds.has(s.id));
          // Enrich existing rows too — the cloud merge fills in originChannel /
          // runtime / title that the local copy may be missing.
          const updated = prev.map(s => {
            const match = page.find((p: ChatSession) => p.id === s.id);
            return match ? { ...s, ...match } : s;
          });
          return fresh.length > 0 ? [...fresh, ...updated] : updated;
        });
      } catch {
        // best-effort — the next focus retries
      }
    };
    const onVisible = () => { if (!document.hidden) refreshFirstPage(); };
    window.addEventListener('focus', refreshFirstPage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshFirstPage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isExpanded]);

  // Close modal on Escape key
  useEffect(() => {
    if (!deleteTarget) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDeleteTarget(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [deleteTarget]);

  // IntersectionObserver for infinite scroll
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
          fetchSessionsPage(false);
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, nextCursor]);

  const fetchSessionsPage = async (initial: boolean = true) => {
    try {
      if (initial) {
        // Don't flash the shimmer when cached rows are already on screen.
        if (sessions.length === 0) setIsLoading(true);
      } else {
        setIsLoadingMore(true);
      }

      const cursor = initial ? undefined : (nextCursor ?? undefined);
      const { data: workspaceData } = await api.get('/sessions', {
        params: { limit: PAGE_SIZE, cursor },
      });

      const page = (workspaceData.sessions || []).map((s: ChatSession) => ({
        ...s,
        created_at: s.createdAt,
        title: s.title || 'New conversation',
      }));

      if (initial) {
        setSessions(page);
      } else {
        setSessions(prev => [...prev, ...page]);
      }

      setNextCursor(workspaceData.nextCursor ?? null);
      setHasMore(workspaceData.hasMore ?? false);
    } catch (error) {
      console.error('Error fetching sessions:', error);
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  };

  const handleSessionClick = useCallback((session: ChatSession) => {
    // If the session is already open in a tab, switch to it
    const existingTab = tabs.find((t) => t.sessionId === session.id);
    if (existingTab) {
      switchTab(existingTab.id);
    } else {
      // Open in a new tab
      addTab(session.id, session.title || 'New conversation');
    }
  }, [tabs, switchTab, addTab]);

  const handleDeleteClick = useCallback((e: React.MouseEvent, session: ChatSession) => {
    e.stopPropagation(); // Don't switch to the session
    setDeleteTarget(session);
  }, []);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteSessionApi(deleteTarget.id);

      // Purge the deleted session from the in-memory session store + workspace
      // refs/maps. Without this the cached live state survives and can be
      // re-restored (a deleted chat keeps showing); it only cleared on restart.
      window.dispatchEvent(new CustomEvent('session-deleted', {
        detail: { sessionId: deleteTarget.id },
      }));

      // Close the tab if this session is open
      const openTab = tabs.find((t) => t.sessionId === deleteTarget.id);
      if (openTab) {
        closeTab(openTab.id);
      }

      // Remove from local list immediately
      setSessions((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (error) {
      console.error('Failed to delete session:', error);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <div className={`
        flex-1 overflow-y-auto custom-scrollbar px-3 py-4 mt-2
        transition-opacity duration-500 ease-in-out
        ${/* Desktop: pin to the expanded width so the list doesn't reflow while the
             sidebar slides — it stays laid out and is clipped by the sidebar's
             overflow-hidden. Mobile drawer slides via transform, so w-full is fine. */''}
        ${isMobile ? 'w-full' : 'w-65 shrink-0'}
        ${isExpanded ? 'opacity-100 delay-200' : 'opacity-0 pointer-events-none'}
      `}>
        <div className="text-xs font-family-satoshi font-bold text-[#808080] mb-2 px-2">Your chats</div>
        <div className="flex flex-col gap-0.5">
          {isLoading ? (
            <div className="flex flex-col gap-0.5">
              {[...Array(10)].map((_, i) => (
                <div key={i} className="px-2 py-2">
                  <div className="h-5 w-full rounded bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative">
                    <div className="absolute inset-0 shimmer" />
                  </div>
                </div>
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <div className="text-sm font-family-satoshi text-[#808080] px-2 py-2">No chats yet</div>
          ) : (
            <>
              {sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  isActive={activeSessionId === session.id}
                  // A cloud chat whose history lives on the now-offline cloud
                  // can't be opened — grey it out until the cloud is back.
                  cloudOffline={session.runtime === 'cloud' && !cloudStatusLoading && !cloudOnline}
                  emailProvider={emailProvider}
                  onSelect={handleSessionClick}
                  onDelete={handleDeleteClick}
                />
              ))}
              {/* Sentinel for infinite scroll */}
              <div ref={sentinelRef} className="h-1" />
              {isLoadingMore && (
                <div className="flex justify-center py-2">
                  <div className="w-4 h-4 border-2 border-gray-300 dark:border-gray-600 border-t-gray-600 dark:border-t-gray-300 rounded-full animate-spin" />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Delete confirmation modal — portaled to <body> so it isn't
          confined to the sidebar's containing block. The sidebar gets
          .glass-surface in glass mode, which applies backdrop-filter
          and (per CSS spec) creates a containing block for fixed-
          position descendants. Without the portal, the dialog would
          render inside the sidebar's bounds instead of centered on the
          viewport. */}
      {deleteTarget && createPortal(
        <div className="fixed inset-0 z-10001 flex items-center justify-center">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/40" onClick={() => setDeleteTarget(null)} />

          {/* Dialog */}
          <div className="
            relative z-10
            bg-white dark:bg-[#1a1a1a]
            border border-gray-200 dark:border-white/10
            shadow-2xl rounded-2xl px-6 py-5
            min-w-70 max-w-85
            font-family-satoshi
          ">
            <p className="text-sm font-medium text-gray-900 dark:text-white mb-1 text-center">
              Delete "{deleteTarget.title || 'New conversation'}"?
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-5 text-center">
              This will permanently delete "{deleteTarget.title || 'New conversation'}" and all its files.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
              >
                {isDeleting ? <span className="shimmer-red">Deleting</span> : 'Delete'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default memo(ChatHistoryList);
