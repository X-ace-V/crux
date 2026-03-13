import { useRef, useState, useCallback, useEffect } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import DropOverlay from '../components/uploads/DropOverlay';
import { useEnvironment } from '../context/EnvironmentContext';
import { useCowork } from '../context/CoworkContext';
import { useTheme } from '../context/ThemeContext';
import useIsMobile from '../hooks/useIsMobile';
import { useIsCompact } from '../hooks/useIsMobile';
import DesktopWhite from '../assets/desktop-white.svg';
import DesktopBlack from '../assets/desktop-black.svg';

const ChatPage = () => {
  const { isOpen, panelView, openEnvironment, toggleEnvironment, computerTab, setComputerTab } = useEnvironment();
  const isMobile = useIsMobile();
  const isCompact = useIsCompact(); // < 1024px: both mobile + tablet
  const { theme } = useTheme();

  const desktopIcon = theme === 'dark' ? DesktopWhite : DesktopBlack;

  const coworkContext = useCowork();
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const messages = coworkContext.messages;
  const isLoading = coworkContext.isLoading;
  const fileDiffs = coworkContext.fileDiffs;

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && panelView === 'thoughts';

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

  // Auto-open computer panel when resuming a session that has files
  useEffect(() => {
    const handleSessionFiles = () => {
      if (!isOpen) {
        setComputerTab('files');
        openEnvironment();
      }
    };
    window.addEventListener('session-files-loaded', handleSessionFiles);
    return () => window.removeEventListener('session-files-loaded', handleSessionFiles);
  }, [isOpen, setComputerTab, openEnvironment]);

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
            <ChatStream messages={messages} isLoading={isLoading} scrollContainerRef={chatScrollRef} />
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

      {/* 3. THOUGHTS SIDEBAR */}
      {isCompact ? (
        /* Tablet + Mobile: full-screen overlay */
        isOverlayOpen && (
          <div className="fixed top-9 left-0 right-0 bottom-0 z-[60] bg-light-bg dark:bg-dark-bg">
            <div className="w-full h-full">
              {panelView === 'thoughts' && <ThoughtSidebar />}
            </div>
          </div>
        )
      ) : (
        /* Desktop: side panel */
        <div className={`
          h-full bg-light-bg dark:bg-dark-bg
          border-l border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
          transition-all duration-300 ease-in-out overflow-hidden
          ${isOverlayOpen ? 'w-[30%] min-w-[320px] opacity-100' : 'w-0 opacity-0'}
        `}>
          <div className="w-full h-full min-w-[320px]">
            {panelView === 'thoughts' && <ThoughtSidebar />}
          </div>
        </div>
      )}

    </div>
  );
};

export default ChatPage;
