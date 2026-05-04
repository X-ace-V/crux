/**
 * Main chat page — renders the message stream, welcome input, error banner,
 * and an optional side panel (Cowork logs or file explorer). Manages per-session
 * scroll position, sidebar state, drag-and-drop uploads, and auto-opens the
 * file panel when the first diff appears.
 */

import { useRef, useEffect, useState, memo} from 'react';
import { useOutletContext } from 'react-router-dom';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import type { MainLayoutOutletContext } from '../layouts/MainLayout';
import { useEnvironment } from '../context/EnvironmentContext';
import { useCowork } from '../context/CoworkContext';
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
  const isMobile = useIsMobile();
  const isCompact = useIsCompact(); // < 1024px: both mobile + tablet
  const { theme } = useTheme();

  const isDark = theme === 'dark';
  const desktopIcon = isDark ? DesktopWhite : DesktopBlack;
  const docsIcon = isDark ? DocsWhite : DocsBlack;

  const coworkContext = useCowork();
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const prevSessionIdRef = useRef<string | null>(null);
  const scrollPositions = useRef<Map<string, number>>(new Map());
  const sidebarStates = useRef<Map<string, boolean>>(new Map());
  const prevDiffsEmptyBySession = useRef<Map<string, boolean>>(new Map());
  const isOpenRef = useRef(isOpen);
  useEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);

  const messages = coworkContext.messages;
  const isLoading = coworkContext.isLoading;
  const isConnected = coworkContext.isConnected;
  const reconnectState = coworkContext.reconnectState;
  const reconnectAttempt = coworkContext.reconnectAttempt;
  const maxReconnectAttempts = coworkContext.maxReconnectAttempts;
  const manualReconnect = coworkContext.manualReconnect;
  const chatError = coworkContext.error;
  const clearError = coworkContext.clearError;
  const fileDiffs = coworkContext.fileDiffs;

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

  // Persist and restore scroll position + sidebar state across session switches
  useEffect(() => {
    const currentId = coworkContext.sessionId;
    const prevId = prevSessionIdRef.current;

    if (prevId && prevId !== currentId) {
      if (chatScrollRef.current) {
        scrollPositions.current.set(prevId, chatScrollRef.current.scrollTop);
      }
      sidebarStates.current.set(prevId, isOpenRef.current);
    }

    if (currentId && currentId !== prevId) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = chatScrollRef.current;
          if (!el) return;
          const saved = scrollPositions.current.get(currentId);
          if (saved !== undefined) {
            el.scrollTop = saved;
          }
        });
      });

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
  const sessionId = coworkContext.sessionId;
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
    const currentSessionId = coworkContext.sessionId;
    if (!currentSessionId) return;

    const wasEmpty = prevDiffsEmptyBySession.current.get(currentSessionId) ?? true;
    const isNonEmpty = fileDiffs.length > 0;
    prevDiffsEmptyBySession.current.set(currentSessionId, !isNonEmpty);

    const hasSavedPreference = sidebarStates.current.has(currentSessionId);
    if (wasEmpty && isNonEmpty && !isOpen && !hasSavedPreference) {
      setComputerTab('files');
      openEnvironment();
    }
  }, [fileDiffs, isOpen, openEnvironment, coworkContext.sessionId]);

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
        {isChatMode && (
          <div
            ref={chatScrollRef}
            className="absolute inset-0 overflow-y-auto custom-scrollbar pb-35"
            style={{
              maskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))',
              WebkitMaskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))'
            }}
          >
            <ChatStream messages={messages} isLoading={isLoading} scrollContainerRef={chatScrollRef} sessionId={coworkContext.sessionId} />
          </div>
        )}

        <div className={`
          absolute left-0 w-full flex justify-center transition-all duration-500 ease-in-out
          ${isChatMode
            ? 'bottom-0 pb-4'
            : isMobile
              ? 'top-0 bottom-0 pb-4'
              : 'top-1/2 -translate-y-1/2 -mt-10'}
        `}>
          <WelcomeInput
            key={coworkContext.sessionId ?? 'new'}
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
