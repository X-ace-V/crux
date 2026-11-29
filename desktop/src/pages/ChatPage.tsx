/**
 * Main chat page — renders the message stream, welcome input, error banner,
 * and an optional side panel (Workspace logs or file explorer). Manages per-session
 * scroll position, sidebar state, drag-and-drop uploads, and auto-opens the
 * file panel when the first diff appears.
 */

import { useRef, useEffect, useLayoutEffect, useState, useCallback, memo} from 'react';
import { useOutletContext } from 'react-router-dom';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import WorkspaceEnvironment from '../components/workspace/WorkspaceEnvironment';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import type { MainLayoutOutletContext } from '../layouts/MainLayout';
import { useEnvironment } from '../context/EnvironmentContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTabs } from '../context/TabContext';
import { useTheme } from '../context/ThemeContext';
import useIsMobile from '../hooks/useIsMobile';
import { useIsCompact } from '../hooks/useIsMobile';
import DesktopWhite from '../assets/desktop-white.svg';
import DesktopBlack from '../assets/desktop-black.svg';
import DocsWhite from '../assets/docs-white.svg';
import DocsBlack from '../assets/docs-black.svg';

const ChatPage = () => {
  const { isOpen, openEnvironment, closeSidePanel, computerTab, setComputerTab } = useEnvironment();
  const { tabs } = useTabs();
  const isMobile = useIsMobile();
  const isCompact = useIsCompact(); // < 1024px: both mobile + tablet
  const { theme } = useTheme();

  const isDark = theme === 'dark';
  const desktopIcon = isDark ? DesktopWhite : DesktopBlack;
  const docsIcon = isDark ? DocsWhite : DocsBlack;

  const workspaceContext = useWorkspace();
  const {
    sessionId,
    messages,
    isLoading,
    error: chatError,
    clearError,
    fileDiffs,
    saveScrollPosition,
    getScrollPosition,
    getScrollAnchor,
  } = workspaceContext;
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const scrollContainerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const streamSnapshots = useRef<Map<string, { messages: typeof messages; isLoading: boolean }>>(new Map());
  // Per-session canonical message array. Switching back to an idle chat hands
  // the active layer a freshly-restored array with identical content; returning
  // the cached reference keeps ChatStream/MessageBubble from re-rendering, so
  // the chat doesn't reflow-to-top on every tab switch (Chrome-like switching).
  const stableMessagesRef = useRef<Map<string, { sig: string; arr: typeof messages }>>(new Map());
  const [streamSessionIds, setStreamSessionIds] = useState<string[]>([]);
  const prevSessionIdRef = useRef<string | null>(null);
  // Sessions whose scroll has already been restored once (their first load).
  // A revisit relies on the still-mounted layer keeping its own scrollTop — we
  // never re-apply scroll on a plain tab switch, which is what caused the
  // visible "snap to position" after showing the top.
  const restoredSessionIdsRef = useRef<Set<string>>(new Set());
  const sidebarStates = useRef<Map<string, boolean>>(new Map());
  const prevDiffsEmptyBySession = useRef<Map<string, boolean>>(new Map());
  const isOpenRef = useRef(isOpen);
  useEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);

  // Per-tab layout that differs between sessions (the panel's open/closed
  // width, the input box's center-vs-bottom position) must not animate when
  // you switch tabs — only when it changes organically within a session (user
  // toggles the panel, or sends the first message). Otherwise a difference
  // between two tabs gets rendered as a slide every switch. We suppress those
  // transitions for the frame a session switch applies the new tab's state,
  // then restore them — Chrome-tab behaviour.
  const [suppressSwitchTransition, setSuppressSwitchTransition] = useState(false);
  const [renderedSessionId, setRenderedSessionId] = useState<string | null>(sessionId ?? null);

  // Detect the session switch DURING render (not in an effect). The input's
  // center-vs-bottom position flips from `messages` in the very render the
  // active session changes — an effect fires after that render has already
  // committed and the slide has begun. Setting the flag here makes it true in
  // the same render the layout flips, so it snaps. Guarded set → no loop.
  if ((sessionId ?? null) !== renderedSessionId) {
    setRenderedSessionId(sessionId ?? null);
    setSuppressSwitchTransition(true);
  }

  // Re-enable transitions once the snapped layout has committed, so organic
  // changes (user toggles the panel, sends the first message) still animate.
  useEffect(() => {
    if (!suppressSwitchTransition) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setSuppressSwitchTransition(false));
    });
    return () => { cancelAnimationFrame(raf1); if (raf2) cancelAnimationFrame(raf2); };
  }, [suppressSwitchTransition]);

  // The panel slides open/closed by animating its width. To stop its content
  // re-wrapping every frame (the sidebar avoids this with a fixed-width inner),
  // we pin the inner content to the panel's OPEN width and let the animating
  // outer clip it. The sidebar's open width is a constant 260px; the panel's is
  // a dynamic 70%, so we measure the chat area and compute it. The area width
  // doesn't change while the panel toggles, so the content never reflows then.
  const rootRef = useRef<HTMLDivElement>(null);
  const [areaWidth, setAreaWidth] = useState(0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setAreaWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const panelOpenWidth = areaWidth ? Math.round(areaWidth * 0.70) : null; // matches w-[70%]

  const savedScrollPosition = sessionId ? getScrollPosition(sessionId) : -1;
  const savedScrollAnchor = sessionId ? getScrollAnchor(sessionId) : null;
  const visibleStreamSessionIds =
    sessionId && (isLoading || messages.length > 0)
      ? streamSessionIds.includes(sessionId)
        ? streamSessionIds
        : [...streamSessionIds, sessionId]
      : streamSessionIds;

  useEffect(() => {
    if (!sessionId || (!isLoading && messages.length === 0)) return;
    streamSnapshots.current.set(sessionId, { messages, isLoading });
    setStreamSessionIds((prev) => prev.includes(sessionId) ? prev : [...prev, sessionId]);
  }, [sessionId, messages, isLoading]);

  useEffect(() => {
    const openSessionIds = new Set(
      tabs
        .filter((tab) => tab.type !== 'settings' && tab.sessionId)
        .map((tab) => tab.sessionId as string),
    );
    if (sessionId) openSessionIds.add(sessionId);

    setStreamSessionIds((prev) => {
      const next = prev.filter((id) => openSessionIds.has(id));
      if (next.length === prev.length) return prev;
      for (const id of prev) {
        if (!openSessionIds.has(id)) {
          streamSnapshots.current.delete(id);
          scrollContainerRefs.current.delete(id);
          stableMessagesRef.current.delete(id);
          restoredSessionIdsRef.current.delete(id);
        }
      }
      return next;
    });
  }, [tabs, sessionId]);

  useLayoutEffect(() => {
    chatScrollRef.current = sessionId ? scrollContainerRefs.current.get(sessionId) ?? null : null;
  }, [sessionId, visibleStreamSessionIds.length]);

  // Return a stable array reference for an IDLE session whose content is
  // unchanged, so flipping a layer between snapshot and live (on tab switch)
  // doesn't change the `messages` prop identity and therefore doesn't re-render
  // or reflow the chat. Streaming sessions are passed through untouched so live
  // updates always render.
  const stabilizeMessages = useCallback(
    (id: string, msgs: typeof messages, loading: boolean): typeof messages => {
      const last = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      // Never stabilize a session that's mid-turn (loading, or its last bubble is
      // still streaming). Otherwise an update that doesn't change message count or
      // text length — most importantly the final isStreaming true->false flip that
      // swaps the spinning loader for the copy button — is swallowed by the cache
      // and the loader spins forever on a finished answer. Only fully-idle
      // sessions are stabilized, which is all the tab-switch smoothness needs.
      if (loading || last?.isStreaming) return msgs;
      const sig = `${msgs.length}|${last?.messageId ?? ''}|${last?.content?.length ?? 0}|${last?.status ?? ''}`;
      const cached = stableMessagesRef.current.get(id);
      if (cached && cached.sig === sig) return cached.arr;
      stableMessagesRef.current.set(id, { sig, arr: msgs });
      return msgs;
    },
    [],
  );

  const bindScrollContainer = useCallback((streamSessionId: string, node: HTMLDivElement | null) => {
    if (node) {
      scrollContainerRefs.current.set(streamSessionId, node);
      if (streamSessionId === sessionId) {
        chatScrollRef.current = node;
      }
    } else {
      scrollContainerRefs.current.delete(streamSessionId);
      if (streamSessionId === sessionId) {
        chatScrollRef.current = null;
      }
    }
  }, [sessionId]);

  const findAnchorElement = useCallback((container: HTMLDivElement, messageKey: string): HTMLElement | null => {
    const nodes = container.querySelectorAll<HTMLElement>('[data-chat-message-key]');
    for (const node of nodes) {
      if (node.dataset.chatMessageKey === messageKey) return node;
    }
    return null;
  }, []);

  const getVisibleScrollAnchor = useCallback((container: HTMLDivElement) => {
    const containerRect = container.getBoundingClientRect();
    const nodes = container.querySelectorAll<HTMLElement>('[data-chat-message-key]');

    for (const node of nodes) {
      const messageKey = node.dataset.chatMessageKey;
      if (!messageKey) continue;
      const rect = node.getBoundingClientRect();
      if (rect.bottom > containerRect.top) {
        return {
          messageKey,
          offset: rect.top - containerRect.top,
        };
      }
    }

    return null;
  }, []);

  const saveCurrentScrollPosition = useCallback((container: HTMLDivElement, currentSessionId: string) => {
    saveScrollPosition(
      currentSessionId,
      container.scrollTop,
      getVisibleScrollAnchor(container),
    );
  }, [getVisibleScrollAnchor, saveScrollPosition]);

  // Auto-dismiss error banners after 5 seconds
  const errorDismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!chatError) return;
    if (errorDismissTimer.current) clearTimeout(errorDismissTimer.current);
    errorDismissTimer.current = setTimeout(clearError, 5000);
    return () => {
      if (errorDismissTimer.current) clearTimeout(errorDismissTimer.current);
    };
  }, [chatError, clearError]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || !sessionId) return;

    let saveFrame: number | null = null;
    const save = () => {
      saveFrame = null;
      saveCurrentScrollPosition(el, sessionId);
    };
    const handleScroll = () => {
      if (saveFrame !== null) return;
      saveFrame = requestAnimationFrame(save);
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (saveFrame !== null) cancelAnimationFrame(saveFrame);
      saveCurrentScrollPosition(el, sessionId);
      el.removeEventListener('scroll', handleScroll);
    };
  }, [sessionId, saveCurrentScrollPosition, messages.length]);

  useEffect(() => {
    const saveActiveTabScroll = () => {
      if (!sessionId) return;
      const el = scrollContainerRefs.current.get(sessionId) ?? chatScrollRef.current;
      if (!el) return;
      saveCurrentScrollPosition(el, sessionId);
    };

    window.addEventListener('workspace-before-tab-deactivate', saveActiveTabScroll);
    return () => window.removeEventListener('workspace-before-tab-deactivate', saveActiveTabScroll);
  }, [sessionId, saveCurrentScrollPosition]);

  useLayoutEffect(() => {
    if (!sessionId || messages.length === 0) return;

    const saved = getScrollPosition(sessionId);
    const anchor = getScrollAnchor(sessionId);
    if ((saved < 0 && !anchor) || restoredSessionIdsRef.current.has(sessionId)) {
      return;
    }

    let frameOne = 0;
    let frameTwo = 0;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let observer: ResizeObserver | null = null;

    const restore = () => {
      if (cancelled) return;
      const el = chatScrollRef.current;
      if (!el) return;

      if (anchor) {
        const anchorEl = findAnchorElement(el, anchor.messageKey);
        if (anchorEl) {
          const containerTop = el.getBoundingClientRect().top;
          const anchorTop = anchorEl.getBoundingClientRect().top;
          el.scrollTop += anchorTop - containerTop - anchor.offset;
          return;
        }
      }

      if (saved >= 0) {
        el.scrollTop = saved;
      }
    };

    const cancelRestore = () => {
      cancelled = true;
    };

    restore();

    frameOne = requestAnimationFrame(() => {
      restore();
      frameTwo = requestAnimationFrame(() => {
        restore();
        restoredSessionIdsRef.current.add(sessionId);
      });
    });

    const el = chatScrollRef.current;
    if (el) {
      el.addEventListener('wheel', cancelRestore, { passive: true, once: true });
      el.addEventListener('touchstart', cancelRestore, { passive: true, once: true });
      el.addEventListener('pointerdown', cancelRestore, { passive: true, once: true });

      const scheduleRestore = () => {
        requestAnimationFrame(restore);
      };

      observer = new ResizeObserver(scheduleRestore);
      observer.observe(el);
      if (el.firstElementChild) observer.observe(el.firstElementChild);

      const images = Array.from(el.querySelectorAll('img'));
      images.forEach((img) => {
        if (!img.complete) {
          img.addEventListener('load', scheduleRestore, { once: true });
          img.addEventListener('error', scheduleRestore, { once: true });
        }
      });

      timeoutId = setTimeout(() => {
        observer?.disconnect();
        images.forEach((img) => {
          img.removeEventListener('load', scheduleRestore);
          img.removeEventListener('error', scheduleRestore);
        });
      }, 2500);

      return () => {
        cancelRestore();
        cancelAnimationFrame(frameOne);
        cancelAnimationFrame(frameTwo);
        if (timeoutId) clearTimeout(timeoutId);
        observer?.disconnect();
        el.removeEventListener('wheel', cancelRestore);
        el.removeEventListener('touchstart', cancelRestore);
        el.removeEventListener('pointerdown', cancelRestore);
        images.forEach((img) => {
          img.removeEventListener('load', scheduleRestore);
          img.removeEventListener('error', scheduleRestore);
        });
      };
    }

    return () => {
      cancelRestore();
      cancelAnimationFrame(frameOne);
      cancelAnimationFrame(frameTwo);
    };
  }, [sessionId, getScrollPosition, getScrollAnchor, findAnchorElement, messages.length]);

  // Persist and restore sidebar state across session switches
  useEffect(() => {
    const currentId = sessionId;
    const prevId = prevSessionIdRef.current;

    if (prevId && prevId !== currentId) {
      sidebarStates.current.set(prevId, isOpenRef.current);
    }

    if (currentId && currentId !== prevId) {
      // Apply the new tab's panel state. The transition is already suppressed
      // for this render (see the switch detection above), so this snaps.
      const savedSidebarState = sidebarStates.current.get(currentId);
      if (savedSidebarState !== undefined) {
        if (savedSidebarState) {
          openEnvironment();
        } else {
          closeSidePanel();
        }
      }
    }

    prevSessionIdRef.current = currentId;
  }, [workspaceContext.sessionId]);

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen;

  // Auto-close the side panel when landing on a brand-new empty session. Skip
  // sessions that already have a saved panel preference — the restore effect
  // above reopens those on revisit, and we must not clobber it (e.g. a folder
  // connected with files, panel opened, before any chat has started).
  useEffect(() => {
    if (!isChatMode && isOpen && sessionId && !sidebarStates.current.has(sessionId)) {
      closeSidePanel();
    }
  }, [sessionId]);

  const panelWidthClass = isCompact
    ? ''
    : isSplitScreen
      ? 'w-[70%] opacity-100'
      : 'w-0 opacity-0';

  // Auto-open the file panel the first time diffs appear (only for sessions without a saved preference)
  useEffect(() => {
    const currentSessionId = sessionId;
    if (!currentSessionId) return;

    const wasEmpty = prevDiffsEmptyBySession.current.get(currentSessionId) ?? true;
    const isNonEmpty = fileDiffs.length > 0;
    prevDiffsEmptyBySession.current.set(currentSessionId, !isNonEmpty);

    const hasSavedPreference = sidebarStates.current.has(currentSessionId);
    if (wasEmpty && isNonEmpty && !isOpen && !hasSavedPreference) {
      setComputerTab('files');
      openEnvironment();
    }
  }, [fileDiffs, isOpen, openEnvironment, sessionId, setComputerTab]);

  // Drag-and-drop state lives in MainLayout (app-wide blur + drop region). We just
  // read the most recent dropped files from the router outlet context and hand them
  // off to WelcomeInput for processing.
  const { droppedFiles, clearDroppedFiles } = useOutletContext<MainLayoutOutletContext>();

  return (
    <div ref={rootRef} className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

      {/* Chat area — takes full width on compact, shares with panel on desktop */}
      <div className={`
        relative h-full flex flex-col
        ${suppressSwitchTransition ? '' : 'transition-all duration-300 ease-in-out'}
        flex-1 min-w-0
        ${!isCompact ? 'border-r' : ''}
        ${!isCompact && isSplitScreen
          ? 'border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20'
          : 'border-transparent'}
      `}>
        {visibleStreamSessionIds.length > 0 && visibleStreamSessionIds.map((streamSessionId) => {
          const isActiveStream = streamSessionId === sessionId;
          const snapshot = isActiveStream
            ? { messages, isLoading }
            : streamSnapshots.current.get(streamSessionId);
          if (!snapshot) return null;
          const stableMessages = stabilizeMessages(streamSessionId, snapshot.messages, snapshot.isLoading);

          return (
            <div
              key={streamSessionId}
              ref={(node) => bindScrollContainer(streamSessionId, node)}
              className={`absolute inset-0 overflow-y-auto custom-scrollbar pb-35 ${
                isActiveStream
                  ? 'opacity-100 pointer-events-auto z-10'
                  : 'opacity-0 pointer-events-none z-0'
              }`}
              aria-hidden={!isActiveStream}
              style={{
                maskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))',
                WebkitMaskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))'
              }}
            >
              <ChatStream
                messages={stableMessages}
                isLoading={snapshot.isLoading}
                scrollContainerRef={isActiveStream ? chatScrollRef : undefined}
                sessionId={streamSessionId}
                suppressInitialAutoScroll={isActiveStream && (savedScrollPosition >= 0 || !!savedScrollAnchor)}
              />
            </div>
          );
        })}

        <div className={`
          absolute left-0 w-full flex justify-center
          ${suppressSwitchTransition ? '' : 'transition-all duration-500 ease-in-out'}
          ${isChatMode
            ? 'bottom-0 pb-4'
            : isMobile
              ? 'top-0 bottom-0 pb-4'
              : 'top-1/2 -translate-y-1/2 -mt-10'}
        `}>
          <WelcomeInput
            key={sessionId ?? 'new'}
            isChatMode={isChatMode}
            externalFiles={droppedFiles}
            onExternalFilesProcessed={clearDroppedFiles}
          />
        </div>
      </div>

      {/* Side panel — full-screen overlay on compact, inline split on desktop */}
      {isCompact ? (
        isSplitScreen && (
          <div className="fixed top-9 left-0 right-0 bottom-0 z-60 flex flex-col bg-light-bg dark:bg-dark-bg">
            <div className="h-9 shrink-0 flex items-center border-b border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20 bg-light-bg dark:bg-dark-bg">
              <span className="px-4 h-full flex items-center text-xs font-medium text-black dark:text-white">
                {computerTab === 'files' ? 'Files' : 'Diffs'}
              </span>

              <div className="flex-1" />

              <button
                onClick={closeSidePanel}
                className="px-3 h-full flex items-center justify-center cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
              >
                <img src={computerTab === 'files' ? docsIcon : desktopIcon} alt="Close" className="w-4.5 h-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-hidden">
              {computerTab === 'files' ? <CruxEnvironment /> : <WorkspaceEnvironment />}
            </div>
          </div>
        )
      ) : (
        <div className={`
          relative h-full overflow-hidden shrink-0
          ${suppressSwitchTransition ? '' : 'transition-all duration-300 ease-in-out'}
          ${panelWidthClass}
        `}>
          {/* Pinned to the open width and anchored right, so the content holds its
              layout (no re-wrap) while the outer animates/clips it open/closed. */}
          <div
            className="absolute inset-y-0 right-0 overflow-hidden"
            style={{ width: panelOpenWidth ?? '100%' }}
          >
            {computerTab === 'files' ? <CruxEnvironment /> : <WorkspaceEnvironment />}
          </div>
        </div>
      )}

    </div>
  );
};

export default memo(ChatPage);
