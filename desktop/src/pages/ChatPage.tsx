import { useEffect, useRef } from 'react'; 
import { useLocation } from 'react-router-dom';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import CitationsSidebar from '../components/chat/citations/CitationsSidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import { useSessionLoader } from '../hooks/useSessionLoader';
import { useCowork } from '../context/CoworkContext';

const ChatPage = () => {
  const { isOpen, panelView, openEnvironment } = useEnvironment();

  // Detect Cowork Mode
  const location = useLocation();
  const isCoworkMode = location.pathname.includes('/cowork');

  // Use cowork context when in cowork mode, otherwise use session loader
  const coworkContext = isCoworkMode ? useCowork() : null;
  const sessionLoader = useSessionLoader(isCoworkMode);

  // Select the right messages/loading state based on mode
  const messages = isCoworkMode && coworkContext ? coworkContext.messages : sessionLoader.messages;
  const isLoading = isCoworkMode && coworkContext ? coworkContext.isLoading : sessionLoader.isLoading;
  const sendMessage = isCoworkMode && coworkContext ? coworkContext.sendMessage : sessionLoader.sendMessage;

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && (panelView === 'thoughts' || panelView === 'citations');

  const panelWidthClass = isSplitScreen 
    ? (isCoworkMode ? 'w-[50%] opacity-100' : 'w-[60%] opacity-100') 
    : 'w-0 opacity-0';
  
  const hasAutoOpenedRef = useRef(false);

  // Auto-open computer panel ONCE when first tool event arrives
  useEffect(() => {
    // Only run in cowork mode with active context
    if (!isCoworkMode || !coworkContext) {
      hasAutoOpenedRef.current = false;
      return;
    }

    const hasToolEvents = coworkContext.toolEvents.length > 0;

    // Open panel when first tool event arrives
    if (hasToolEvents && !hasAutoOpenedRef.current) {
      openEnvironment();
      hasAutoOpenedRef.current = true;
    }

    // Reset flag when tool events are cleared (new session)
    if (!hasToolEvents) {
      hasAutoOpenedRef.current = false;
    }
  }, [isCoworkMode, coworkContext?.toolEvents.length, openEnvironment]);

  // Reset auto-open flag when session changes
  useEffect(() => {
    hasAutoOpenedRef.current = false;
  }, [coworkContext?.sessionId]);

  return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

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
            onSendMessage={sendMessage}
            isChatMode={isChatMode}
          />
        </div>
      </div>

      {/* 2. COMPUTER PANEL */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0
        ${panelWidthClass}
      `}>
        {isCoworkMode ? <CoworkEnvironment /> : <CruxEnvironment />}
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
          {panelView === 'citations' && <CitationsSidebar />}
        </div>
      </div>

    </div>
  );
};

export default ChatPage;