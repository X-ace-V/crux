/**
 * Main chat page — renders the message stream, welcome input, error banner,
 * and an optional side panel (Cowork logs or file explorer). Manages per-session
 * scroll position, sidebar state, drag-and-drop uploads, and auto-opens the
 * file panel when the first diff appears.
 */

import { useRef, useEffect, useLayoutEffect, useState, useCallback, memo} from 'react';
import { useOutletContext } from 'react-router-dom';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import type { MainLayoutOutletContext } from '../layouts/MainLayout';
import { useEnvironment } from '../context/EnvironmentContext';
import { useCowork } from '../context/CoworkContext';
import { useTabs } from '../context/TabContext';
import { useTheme } from '../context/ThemeContext';
import useIsMobile from '../hooks/useIsMobile';
import { classifyError } from '../utils/errors';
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

  const coworkContext = useCowork();
  const {
    sessionId,
    messages,
    isLoading,
    isConnected,
    reconnectState,
    reconnectAttempt,
    maxReconnectAttempts,
    manualReconnect,
    error: chatError,
    clearError,
    fileDiffs,
    saveScrollPosition,
    getScrollPosition,
    getScrollAnchor,
  } = coworkContext;
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const scrollContainerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const streamSnapshots = useRef<Map<string, { messages: typeof messages; isLoading: boolean }>>(new Map());
  const [streamSessionIds, setStreamSessionIds] = useState<string[]>([]);
  const prevSessionIdRef = useRef<string | null>(null);
  const restoredSessionIdRef = useRef<string | null>(null);
  const sidebarStates = useRef<Map<string, boolean>>(new Map());
  const prevDiffsEmptyBySession = useRef<Map<string, boolean>>(new Map());
  const isOpenRef = useRef(isOpen);
  useEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);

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
        }
      }
      return next;
    });
  }, [tabs, sessionId]);

  useLayoutEffect(() => {
    chatScrollRef.current = sessionId ? scrollContainerRefs.current.get(sessionId) ?? null : null;
  }, [sessionId, visibleStreamSessionIds.length]);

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

  // Per-kind banner dismissal — × hides only the current kind; a fresh kind
  // (reconnecting → disconnected, or new chatError) reappears so the user
  // doesn't get stuck with stale silence.
  const [dismissedBannerKind, setDismissedBannerKind] = useState<'reconnecting' | 'disconnected' | 'error' | null>(null);
  useEffect(() => {
    if (reconnectState === 'connected' && !chatError && isConnected !== false) {
      setDismissedBannerKind(null);
    }
  }, [reconnectState, chatError, isConnected]);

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

    window.addEventListener('cowork-before-tab-deactivate', saveActiveTabScroll);
    return () => window.removeEventListener('cowork-before-tab-deactivate', saveActiveTabScroll);
  }, [sessionId, saveCurrentScrollPosition]);

  useLayoutEffect(() => {
    if (!sessionId || messages.length === 0) return;

    const saved = getScrollPosition(sessionId);
    const anchor = getScrollAnchor(sessionId);
    if ((saved < 0 && !anchor) || restoredSessionIdRef.current === sessionId) {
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
        restoredSessionIdRef.current = sessionId;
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
  }, [coworkContext.sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen;

  // Auto-close the side panel when navigating to an empty session
  useEffect(() => {
    if (!isChatMode && isOpen) {
      closeSidePanel();
    }
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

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
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

      {/* Error / connection-loss / reconnecting banner */}
      {(() => {
        const isReconnecting = reconnectState === 'reconnecting';
        const isDisconnected = reconnectState === 'disconnected';
        const sseDown = isConnected === false && !isReconnecting && !isDisconnected;
        const hasError = !!chatError;

        if (!isReconnecting && !isDisconnected && !sseDown && !hasError) return null;
        const bannerKind = isReconnecting ? 'reconnecting' : isDisconnected ? 'disconnected' : 'error';
        if (dismissedBannerKind === bannerKind) return null;
        const dismissBanner = () => setDismissedBannerKind(bannerKind);

        const STYLES = {
          error: {
            backgroundColor: isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)',
            border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
            borderRadius: 10,
            color: isDark ? '#fca5a5' : '#e07070',
          },
          warning: {
            backgroundColor: isDark ? 'rgba(133, 100, 4, 0.45)' : 'rgba(254, 243, 199, 0.60)',
            border: `1px solid ${isDark ? 'rgba(202, 138, 4, 0.55)' : 'rgba(234, 179, 8, 0.50)'}`,
            borderRadius: 10,
            color: isDark ? '#fde047' : '#a16207',
          },
        };

        // Reconnecting: show amber banner with attempt counter and spinner
        if (isReconnecting) {
          return (
            <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none flex flex-col items-center pt-8 px-4">
              <div
                className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
                style={STYLES.warning}
              >
                <svg className="w-4 h-4 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" d="M12 2a10 10 0 0 1 10 10" />
                </svg>
                <span>Reconnecting... ({reconnectAttempt}/{maxReconnectAttempts})</span>
                <button
                  onClick={dismissBanner}
                  className="ml-2 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
                  aria-label="Dismiss"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          );
        }

        // Disconnected (retries exhausted): show error banner with retry button
        if (isDisconnected) {
          return (
            <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none flex flex-col items-center pt-8 px-4">
              <div
                className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
                style={STYLES.error}
              >
                <span>Connection lost. Your response may have continued on the server.</span>
                <button
                  onClick={manualReconnect}
                  className="ml-2 px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: isDark ? 'rgba(185, 28, 28, 0.40)' : 'rgba(248, 140, 140, 0.40)',
                    border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.60)'}`,
                  }}
                >
                  Retry
                </button>
                <button
                  onClick={dismissBanner}
                  className="ml-1 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
                  aria-label="Dismiss"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          );
        }

        // Regular error / SSE-down banner (existing behavior)
        const classified = hasError
          ? classifyError(chatError)
          : { severity: 'warning' as const, title: 'Connection Issue', message: 'Unable to reach the server. Check your internet connection.' };

        const isWarn = classified.severity === 'warning' || sseDown;

        return (
          <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none flex flex-col items-center pt-8 px-4">
            <div
              className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
              style={isWarn ? STYLES.warning : STYLES.error}
            >
              <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <span>{classified.message}</span>
              <button
                onClick={dismissBanner}
                className="ml-auto opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
                aria-label="Dismiss"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Chat area — takes full width on compact, shares with panel on desktop */}
      <div className={`
        relative h-full transition-all duration-300 ease-in-out flex flex-col
        flex-1 min-w-0
        ${!isCompact && isSplitScreen ? 'border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : ''}
      `}>
        {visibleStreamSessionIds.length > 0 && visibleStreamSessionIds.map((streamSessionId) => {
          const isActiveStream = streamSessionId === sessionId;
          const snapshot = isActiveStream
            ? { messages, isLoading }
            : streamSnapshots.current.get(streamSessionId);
          if (!snapshot) return null;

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
                messages={snapshot.messages}
                isLoading={snapshot.isLoading}
                scrollContainerRef={isActiveStream ? chatScrollRef : undefined}
                sessionId={streamSessionId}
                suppressInitialAutoScroll={isActiveStream && (savedScrollPosition >= 0 || !!savedScrollAnchor)}
              />
            </div>
          );
        })}

        <div className={`
          absolute left-0 w-full flex justify-center transition-all duration-500 ease-in-out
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
              {computerTab === 'files' ? <CruxEnvironment /> : <CoworkEnvironment />}
            </div>
          </div>
        )
      ) : (
        <div className={`
          h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0 flex flex-col
          ${panelWidthClass}
        `}>
          <div className="flex-1 overflow-hidden">
            {computerTab === 'files' ? <CruxEnvironment /> : <CoworkEnvironment />}
          </div>
        </div>
      )}

    </div>
  );
};

export default memo(ChatPage);
