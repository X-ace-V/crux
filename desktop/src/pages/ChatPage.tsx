import { useEffect, useRef, useState, useCallback } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import DropOverlay from '../components/uploads/DropOverlay';
import { useEnvironment } from '../context/EnvironmentContext';
import { useCowork } from '../context/CoworkContext';

const ChatPage = () => {
  const { isOpen, panelView, openEnvironment } = useEnvironment();

  const coworkContext = useCowork();

  const messages = coworkContext.messages;
  const isLoading = coworkContext.isLoading;

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && panelView === 'thoughts';

  const panelWidthClass = isSplitScreen
    ? 'w-[50%] opacity-100'
    : 'w-0 opacity-0';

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

  const hasAutoOpenedRef = useRef(false);

  // Auto-open computer panel ONCE when first tool event arrives
  useEffect(() => {
    const hasToolEvents = coworkContext.toolEvents.length > 0;

    // Open panel when first tool event arrives
    if (hasToolEvents && coworkContext.isAgentWorking && !hasAutoOpenedRef.current) {
      openEnvironment();
      hasAutoOpenedRef.current = true;
    }

    // Reset flag when tool events are cleared (new session)
    if (!hasToolEvents) {
      hasAutoOpenedRef.current = false;
    }
  }, [coworkContext.toolEvents.length, coworkContext.isAgentWorking, openEnvironment]);

  // Reset auto-open flag when session changes
  useEffect(() => {
    hasAutoOpenedRef.current = false;
  }, [coworkContext.sessionId]);

  return (
    <div
      className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <DropOverlay visible={isDragging} />

      {/* 1. CHAT AREA */}
      <div className={`
        relative h-full transition-all duration-300 ease-in-out flex flex-col
        flex-1 min-w-0
        ${isSplitScreen ? 'border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : ''}
      `}>
        {isChatMode && (
          <div
            className="absolute inset-0 overflow-y-auto custom-scrollbar pb-35"
            style={{
              maskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))',
              WebkitMaskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))'
            }}
          >
            <ChatStream messages={messages} isLoading={isLoading} />
          </div>
        )}

        <div className={`
          absolute left-0 w-full flex justify-center transition-all duration-500 ease-in-out
          ${isChatMode ? 'bottom-0 pb-4' : 'top-1/2 -translate-y-1/2 -mt-10'}
        `}>
          <WelcomeInput
            isChatMode={isChatMode}
            externalFiles={droppedFiles}
            onExternalFilesProcessed={clearDroppedFiles}
          />
        </div>
      </div>

      {/* 2. COMPUTER PANEL */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0
        ${panelWidthClass}
      `}>
        <CoworkEnvironment />
      </div>

      {/* 3. SIDEBAR PANEL */}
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

    </div>
  );
};

export default ChatPage;