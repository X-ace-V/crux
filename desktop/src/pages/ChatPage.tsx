import { useRef, useState, useCallback, useEffect } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import DropOverlay from '../components/uploads/DropOverlay';
import { useEnvironment } from '../context/EnvironmentContext';
import { useCowork } from '../context/CoworkContext';
import { useTheme } from '../context/ThemeContext';
import useIsMobile from '../hooks/useIsMobile';
import { useIsCompact } from '../hooks/useIsMobile';
import DesktopWhite from '../assets/desktop-white.svg';
import DesktopBlack from '../assets/desktop-black.svg';

const ChatPage = () => {
  const { isOpen, openEnvironment, closeSidePanel, toggleEnvironment, computerTab, setComputerTab } = useEnvironment();
  const isMobile = useIsMobile();
  const isCompact = useIsCompact(); // < 1024px: both mobile + tablet
  const { theme } = useTheme();

  const isDark = theme === 'dark';
  const desktopIcon = isDark ? DesktopWhite : DesktopBlack;

  const coworkContext = useCowork();
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const prevSessionIdRef = useRef<string | null>(null);
  const scrollPositions = useRef<Map<string, number>>(new Map());

  const messages = coworkContext.messages;
  const isLoading = coworkContext.isLoading;
  const isConnected = coworkContext.isConnected;
  const chatError = coworkContext.error;
  const fileDiffs = coworkContext.fileDiffs;

  // Save scroll position when switching away, restore when switching to
  useEffect(() => {
    const currentId = coworkContext.sessionId;
    const prevId = prevSessionIdRef.current;

    // Save scroll position for the session we're leaving
    if (prevId && prevId !== currentId && chatScrollRef.current) {
      scrollPositions.current.set(prevId, chatScrollRef.current.scrollTop);
    }

    // Restore scroll position for the session we're switching to
    if (currentId && currentId !== prevId) {
      // Wait for messages to render, then restore scroll
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = chatScrollRef.current;
          if (!el) return;
          const saved = scrollPositions.current.get(currentId);
          if (saved !== undefined) {
            el.scrollTop = saved;
          }
          // If no saved position (fresh session), ChatStream's auto-scroll handles it
        });
      });
    }

    prevSessionIdRef.current = currentId;
  }, [coworkContext.sessionId]);

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen;

  // Close environment panel when switching to a new/empty session
  const sessionId = coworkContext.sessionId;
  useEffect(() => {
    if (!isChatMode && isOpen) {
      closeSidePanel();
    }
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Desktop panel width classes (only used when >= 1024px)
  const panelWidthClass = isCompact
    ? ''
    : isSplitScreen
      ? 'w-[50%] opacity-100'
      : 'w-0 opacity-0';

  // Auto-open computer panel on first file change
  const prevDiffsEmptyRef = useRef(true);
  useEffect(() => {
    const wasEmpty = prevDiffsEmptyRef.current;
    const isNonEmpty = fileDiffs.length > 0;
    prevDiffsEmptyRef.current = fileDiffs.length === 0;

    if (wasEmpty && isNonEmpty && !isOpen) {
      setComputerTab('files');
      openEnvironment();
    }
  }, [fileDiffs, isOpen, openEnvironment]);

  // Session resume: don't auto-open computer panel, user can open manually

  // Drag-and-drop state
  const [isDragging, setIsDragging] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[] | null>(null);
  const dragCounter = useRef(0);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      setDroppedFiles(files);
    }
  }, []);

  const clearDroppedFiles = useCallback(() => {
    setDroppedFiles(null);
  }, []);

  return (
    <div
      className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <DropOverlay visible={isDragging} />

      {/* Network error banner */}
      {(isConnected === false || chatError === 'network') && (
        <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none flex flex-col items-center pt-8 px-4">
          <div
            className="pointer-events-auto flex items-center gap-2.5 py-3.5 px-5 font-family-satoshi text-sm font-medium"
            style={{
              backgroundColor: isDark ? 'rgba(130, 130, 14, 0.70)' : 'rgba(255, 255, 0, 0.25)',
              border: '1.5px solid #F8E117',
              borderRadius: 10,
              color: isDark ? '#e2e210' : '#8a7a00',
            }}
          >
            <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
            </svg>
            Network Issue! Please connect to a network
          </div>
        </div>
      )}

      {/* 1. CHAT AREA — always full width when compact */}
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
            isChatMode={isChatMode}
            externalFiles={droppedFiles}
            onExternalFilesProcessed={clearDroppedFiles}
          />
        </div>
      </div>

      {/* 2. COMPUTER PANEL */}
      {isCompact ? (
        /* Tablet + Mobile: full-screen overlay */
        isSplitScreen && (
          <div className="fixed top-9 left-0 right-0 bottom-0 z-[60] flex flex-col bg-light-bg dark:bg-dark-bg">
            {/* Tab Bar with desktop icon to close */}
            <div className="h-9 shrink-0 flex items-center border-b border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20 bg-light-bg dark:bg-dark-bg">
              <button
                onClick={() => setComputerTab('files')}
                className={`px-4 h-full text-xs font-medium transition-colors cursor-pointer ${
                  computerTab === 'files'
                    ? 'text-black dark:text-white border-b-2 border-black dark:border-white'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                Files
              </button>
              <button
                onClick={() => setComputerTab('logs')}
                className={`px-4 h-full text-xs font-medium transition-colors cursor-pointer ${
                  computerTab === 'logs'
                    ? 'text-black dark:text-white border-b-2 border-black dark:border-white'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                Logs
              </button>

              <div className="flex-1" />

              {/* Desktop icon to close panel */}
              <button
                onClick={toggleEnvironment}
                className="px-3 h-full flex items-center justify-center cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
              >
                <img src={desktopIcon} alt="Close" className="w-4.5 h-4.5" />
              </button>
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-hidden">
              {computerTab === 'files' ? <CruxEnvironment /> : <CoworkEnvironment />}
            </div>
          </div>
        )
      ) : (
        /* Desktop: side-by-side panel */
        <div className={`
          h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0 flex flex-col
          ${panelWidthClass}
        `}>
          {/* Tab Bar */}
          <div className="h-9 shrink-0 flex items-center border-b border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20 bg-light-bg dark:bg-dark-bg">
            <button
              onClick={() => setComputerTab('files')}
              className={`px-4 h-full text-xs font-medium transition-colors cursor-pointer ${
                computerTab === 'files'
                  ? 'text-black dark:text-white border-b-2 border-black dark:border-white'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              Files
            </button>
            <button
              onClick={() => setComputerTab('logs')}
              className={`px-4 h-full text-xs font-medium transition-colors cursor-pointer ${
                computerTab === 'logs'
                  ? 'text-black dark:text-white border-b-2 border-black dark:border-white'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              Logs
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-hidden">
            {computerTab === 'files' ? <CruxEnvironment /> : <CoworkEnvironment />}
          </div>
        </div>
      )}

    </div>
  );
};

export default ChatPage;
