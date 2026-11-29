// components/overlay/OverlaySearchModal.tsx
// Draggable overlay modal listing past sessions for the search button.
// Matches the desktop ChatHistoryList aesthetic: same row layout, same
// red delete icon, same delete confirmation modal copy.
//
// Mode-aware:
//   - 'live-assist'  → lists liveAssist sessions, click to resumeSession()
//   - 'normal'       → lists normal-agent sessions, click to loadSession()
//
// Drag handle is the HEADER bar only — clicking the body / rows / buttons
// won't start a drag, so users can interact with the list normally.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDraggable } from '../../hooks/useDraggable';
import FadeClip from '../common/FadeClip';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { fetchSessions, fetchSession, deleteSessionApi } from '../../api/workspaceApi';
import { fetchLiveAssistSession, type LiveAssistSessionListing } from '../../api/liveAssistApi';
import { extractErrorMessage } from '../../utils/errors';
import type { ChatSessionSummary } from '../../types/workspace';
import SearchWhite from '../../assets/search-white.svg';
import deleteIcon from '../../assets/delete.svg';

// Live-assist persists user turns as "[USER]: text\n[OTHER]: text" so the
// LLM can tell speakers apart. The search modal preview should hide that
// machinery and just show what was actually said.
const stripSpeakerLabels = (raw: string): string => {
  if (!raw) return '';
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\[(USER|OTHER|AGENT[^\]]*)\]:\s*/i, ''))
    .filter((line) => line.trim().length > 0)
    .join(' ');
};

const MODAL_WIDTH = 640;
// Fixed list height (not a max) so the modal always opens at the same size,
// even with only a couple of sessions — matching the response box's collapsed
// inner height (OverlayResponseBox COLLAPSED_INNER_MAX_HEIGHT) so the two
// surfaces feel like the same size.
const LIST_HEIGHT = 350;

interface OverlaySearchModalProps {
  open: boolean;
  mode: 'live-assist' | 'normal';
  onClose: () => void;
}

interface ListedSession {
  id: string;
  title: string;
  subtitle: string;
  timestamp: string;
}

const formatTimeAgo = (iso: string): string => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const ms = Date.now() - t;
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
};

const initialPosition = (): { x: number; y: number } => {
  const x = typeof window !== 'undefined'
    ? Math.max(8, Math.round((window.innerWidth - MODAL_WIDTH) / 2))
    : 100;
  return { x, y: 88 };
};

const OverlaySearchModal = ({ open, mode, onClose }: OverlaySearchModalProps) => {
  const liveAssist = useLiveAssistContext();
  const workspace = useWorkspace();
  const [items, setItems] = useState<ListedSession[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  // Cache of "first user message" previews keyed by session id, populated on
  // hover so we don't fetch every session up-front.
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<ListedSession | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { position, setPosition, onMouseDown, elementRef } = useDraggable({
    initialPosition: initialPosition(),
    padding: 8,
  });

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      if (mode === 'live-assist') {
        const list: LiveAssistSessionListing[] = await liveAssist.listSessions();
        setItems(list.map((s) => {
          const cleanedFirst = stripSpeakerLabels(s.firstUserPreview || '');
          return {
            id: s.id,
            title: s.title || (cleanedFirst ? cleanedFirst.slice(0, 60) : 'Untitled live session'),
            subtitle: `${Math.max(1, Math.floor(s.messageCount / 2))} turn${s.messageCount === 2 ? '' : 's'}`,
            timestamp: s.updatedAt,
          };
        }));
        // Pre-cache the cleaned first-user preview that the API already gave us.
        setPreviews((prev) => {
          const next = { ...prev };
          for (const s of list) {
            const cleaned = stripSpeakerLabels(s.firstUserPreview || '');
            if (cleaned) next[s.id] = cleaned;
          }
          return next;
        });
      } else {
        const res = await fetchSessions(50);
        setItems(res.sessions.map((s: ChatSessionSummary) => ({
          id: s.id,
          title: s.title || 'New conversation',
          subtitle: s.mode === 'opencode' ? 'Build mode' : 'Sandbox',
          timestamp: s.updatedAt || s.createdAt,
        })));
      }
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Could not load sessions.'));
    } finally {
      setLoading(false);
    }
  }, [mode, liveAssist]);

  useEffect(() => {
    if (open) {
      void refresh();
      // In the next frame: focus, and open the modal centred just below the
      // input pill (not a fixed screen spot that looks disconnected from it).
      // The overlay window is expanding to the full work-area (anchored at the
      // work-area corner) with the pill kept in place; computing the pill's
      // on-screen position minus the work-area origin gives its position in the
      // expanded viewport — correct whether or not the expand has landed yet.
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        const pill = document.querySelector('[data-overlay-pill]');
        if (!pill) return;
        const r = pill.getBoundingClientRect();
        const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
        const availLeft = scr.availLeft ?? 0;
        const availTop = scr.availTop ?? 0;
        const maxX = (window.screen.availWidth || window.innerWidth) - MODAL_WIDTH - 8;
        const centeredX = window.screenX + r.left + r.width / 2 - MODAL_WIDTH / 2 - availLeft;
        setPosition({
          x: Math.max(8, Math.min(Math.round(centeredX), Math.round(maxX))),
          y: Math.max(8, Math.round(window.screenY + r.bottom - availTop + 8)),
        });
      });
    } else {
      setQuery('');
      setHovered(null);
      setDeleteTarget(null);
    }
  }, [open, refresh, setPosition]);

  // Esc closes (or cancels delete confirm if open).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (deleteTarget) setDeleteTarget(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, deleteTarget]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) =>
      it.title.toLowerCase().includes(q) ||
      it.subtitle.toLowerCase().includes(q) ||
      (previews[it.id] || '').toLowerCase().includes(q),
    );
  }, [items, query, previews]);

  // Lazy-load the first user message of a session when the user hovers a row.
  // We cache it indefinitely for the modal's lifetime.
  const ensurePreview = useCallback(async (sessionId: string) => {
    if (previews[sessionId]) return;
    try {
      if (mode === 'live-assist') {
        const messages = await fetchLiveAssistSession(sessionId);
        const firstUser = messages.find((m) => m.role === 'user')?.content || '';
        const cleaned = stripSpeakerLabels(firstUser).slice(0, 200);
        if (cleaned) setPreviews((prev) => ({ ...prev, [sessionId]: cleaned }));
      } else {
        const session = await fetchSession(sessionId);
        const firstUser = session?.messages?.find((m: any) => m.role === 'user')?.content || '';
        if (firstUser) setPreviews((prev) => ({ ...prev, [sessionId]: firstUser.slice(0, 200) }));
      }
    } catch { /* best-effort — leave preview blank */ }
  }, [mode, previews]);

  const handleHover = useCallback((id: string) => {
    setHovered(id);
    void ensurePreview(id);
  }, [ensurePreview]);

  const handlePick = useCallback((id: string) => {
    if (mode === 'live-assist') {
      liveAssist.resumeSession(id);
    } else {
      // Previously tried (workspace as any).session?.loadSession — that path
      // never existed on the context value, so the click was a silent no-op.
      // loadSession is now a first-class context method; await so errors
      // surface instead of being swallowed by the old try/catch.
      void workspace.loadSession(id);
    }
    onClose();
  }, [mode, liveAssist, workspace, onClose]);

  const askDelete = useCallback((it: ListedSession, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeleteTarget(it);
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (mode === 'live-assist') await liveAssist.deleteSession(deleteTarget.id);
      else await deleteSessionApi(deleteTarget.id);
      setItems((prev) => prev.filter((it) => it.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Could not delete that session.'));
    } finally {
      setIsDeleting(false);
    }
  }, [deleteTarget, mode, liveAssist]);

  if (!open) return null;

  // Portal the modal out of the input-pill DOM tree so the input pill's own
  // draggable handler never sees mousedown events from inside the modal.
  // This was the root cause of "drag the modal → input pill drags too".
  const portalTarget = typeof document !== 'undefined' ? document.body : null;
  if (!portalTarget) return null;

  const modalNode = (
    <>
      {/* Backdrop — click outside to close. Lower z than the modal. */}
      <div
        className="fixed inset-0 z-10001 pointer-events-auto"
        data-overlay-interactive
        data-overlay-fullscreen
        onClick={onClose}
        // Stop mousedown bubbling so the input pill's draggable doesn't
        // pick it up (defense in depth — portal already prevents it).
        onMouseDown={(e) => e.stopPropagation()}
      />
      <div
        ref={elementRef}
        data-overlay-interactive
        className="pointer-events-auto fixed z-10002 font-family-satoshi"
        style={{ left: position.x, top: position.y, width: MODAL_WIDTH, maxWidth: 'calc(100vw - 32px)' }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="rounded-2xl overlay-frost border border-white/15 shadow-2xl overflow-hidden flex flex-col">
          {/* HEADER — the only drag handle. Mousedown anywhere else (rows,
              input, buttons) does NOT initiate a drag, so the modal feels
              like a normal popover with a draggable title bar. */}
          <div
            className="px-3 py-2 border-b border-white/10 flex items-center gap-2 shrink-0 cursor-grab active:cursor-grabbing select-none"
            onMouseDown={onMouseDown}
          >
            <img src={SearchWhite} alt="" className="w-3.5 h-3.5 opacity-70 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Prevent the drag handler from grabbing focus away from input.
              onMouseDown={(e) => e.stopPropagation()}
              placeholder={mode === 'live-assist' ? 'Search live sessions' : 'Search conversations'}
              className="flex-1 bg-transparent outline-none text-sm text-white placeholder-white/40 font-family-satoshi cursor-text"
            />
            <button
              onClick={onClose}
              onMouseDown={(e) => e.stopPropagation()}
              className="shrink-0 w-5 h-5 flex items-center justify-center rounded-full text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              title="Close (Esc)"
              aria-label="Close"
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M6 6 L18 18 M18 6 L6 18" />
              </svg>
            </button>
          </div>

          {/* BODY — the list. NOT a drag handle. */}
          <div
            className="overflow-y-auto custom-scrollbar px-2 py-2 font-family-satoshi"
            style={{ height: LIST_HEIGHT }}
          >
            {loading && (
              <div className="flex flex-col gap-0.5">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="px-2 py-2">
                    <div className="h-5 w-full rounded bg-white/4 overflow-hidden relative">
                      <div className="absolute inset-0 shimmer" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {error && (
              <div className="px-3 py-3 text-xs text-red-300 font-family-satoshi">{error}</div>
            )}
            {!loading && !error && filtered.length === 0 && (
              <div className="px-3 py-6 text-xs text-white/50 italic text-center font-family-satoshi">
                {query ? 'No matches.' : 'No sessions yet.'}
              </div>
            )}
            {!loading && filtered.map((it) => {
              const preview = previews[it.id];
              const isHovered = hovered === it.id;
              return (
                <div
                  key={it.id}
                  onClick={() => handlePick(it.id)}
                  onMouseEnter={() => handleHover(it.id)}
                  onMouseLeave={() => setHovered((h) => (h === it.id ? null : h))}
                  className="flex flex-col text-left text-sm px-2 py-2 rounded-lg cursor-pointer text-white/90 hover:bg-white/6 transition-colors font-family-satoshi"
                >
                  <div className="flex items-center gap-2">
                    <FadeClip className="flex-1 font-family-satoshi">{it.title}</FadeClip>
                    {/* Collapsed: time at the far end. Hover: delete takes its
                        slot (no reserved width, so the time isn't pushed in). */}
                    {isHovered ? (
                      <button
                        onClick={(e) => askDelete(it, e)}
                        className="shrink-0 p-0.5 rounded hover:bg-white/10 cursor-pointer"
                        title="Delete this session"
                      >
                        <img src={deleteIcon} alt="Delete" className="w-4 h-4" />
                      </button>
                    ) : (
                      <span className="text-[11px] text-white/40 shrink-0 font-family-satoshi">
                        {it.subtitle} · {formatTimeAgo(it.timestamp)}
                      </span>
                    )}
                  </div>
                  {/* Expanded: prompt preview on the left, time dropped to the
                      right (under the delete icon), aligned with the prompt. */}
                  {isHovered && (
                    <div className="flex items-start gap-2 mt-1">
                      {preview && (
                        <div className="text-[11px] text-white/55 line-clamp-2 flex-1 min-w-0 font-family-satoshi">
                          {preview}
                        </div>
                      )}
                      <span className="text-[11px] text-white/40 shrink-0 ml-auto font-family-satoshi">
                        {it.subtitle} · {formatTimeAgo(it.timestamp)}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Delete confirmation — copies the desktop ChatHistoryList dialog verbatim. */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-10003 flex items-center justify-center pointer-events-auto"
          data-overlay-interactive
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
              Delete "{deleteTarget.title}"?
            </p>
            <p className="text-xs text-gray-400 mb-5 text-center font-family-satoshi">
              This will permanently delete "{deleteTarget.title}" and all its history.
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
    </>
  );

  return createPortal(modalNode, portalTarget);
};

export default memo(OverlaySearchModal);
