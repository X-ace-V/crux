import { useState, useRef } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import type { Message } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import CitationsSidebar from '../components/chat/citations/CitationsSidebar';
import { handleWebSearchMessage } from '../handlers/webSearchHandler';
import { handleAgentModeMessage } from '../handlers/agentModeHandler';

// Simple UUID generator for session
const generateSessionId = () => `session-${Math.random().toString(36).substring(2, 9)}`;

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen, panelView } = useEnvironment();

  // Persist session ID across renders
  const sessionIdRef = useRef(generateSessionId());

  // client ID for agent mode:
  const clientIdRef = useRef(`client-${Math.random().toString(36).substring(2, 9)}`);


  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && (panelView === 'thoughts' || panelView === 'citations');
  
  const handleSendMessage = async (text: string, mode?: string) => {
    const callbacks = {
      onUpdateMessages: setMessages,
      onSetLoading: setIsLoading
    };

    if (mode === 'agent') {
      // Agent Mode
      await handleAgentModeMessage(text, clientIdRef.current, callbacks);
    } else if (mode) {
      // Web Search Mode
      await handleWebSearchMessage(text, mode, sessionIdRef.current, callbacks);
    } else {
      // No mode selected - show error or handle regular chat
      console.warn('No mode selected');
    }
  };

  return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

      {/* 1. CHAT AREA: flex-1 allows it to shrink/grow based on siblings */}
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
            onSendMessage={handleSendMessage}
            isChatMode={isChatMode}
          />
        </div>
      </div>

      {/* 2. COMPUTER PANEL: Pushes layout when open */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0
        ${isSplitScreen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
      `}>
        <CruxEnvironment />
      </div>

      {/* 3. SIDEBAR PANEL (Thoughts/Citations): Now pushes layout instead of overlaying */}
      <div className={`
        h-full 
        bg-light-bg dark:bg-dark-bg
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