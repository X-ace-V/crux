import { useState, useRef } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import { sendMessageToAgent } from '../api/websearchApi';
import type { Message, ThinkingStep, SearchMode } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import CitationsSidebar from '../components/chat/citations/CitationsSidebar';

// Simple UUID generator for session
const generateSessionId = () => `session-${Math.random().toString(36).substring(2, 9)}`;

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen, panelView } = useEnvironment();

  // Persist session ID across renders
  const sessionIdRef = useRef(generateSessionId());

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && (panelView === 'thoughts' || panelView === 'citations');
  
  const handleSendMessage = async (text: string, mode?: string) => {
    // Determine if this is a web search request
    const isWebSearch = !!mode; // If mode is provided, it's a web search
    const searchMode = mode as SearchMode | undefined;

    // 1. Add User Message
    const userMsg: Message = { role: 'user', content: text };

    // 2. Add Empty Agent Message with Loading State
    const agentMsg: Message = {
      role: 'agent',
      content: '',
      isStreaming: true,
      thinkingSteps: [],
      isWebSearch,           // Set web search flag
      mode: searchMode       // Set search mode
    };

    setMessages((prev) => [...prev, userMsg, agentMsg]);
    setIsLoading(true);

    // 3. Call Backend with mode
    await sendMessageToAgent(
      text,
      {
        // Handle Answer Token
        onToken: (token) => {
          setMessages((prev) => {
            const newHistory = [...prev];
            const lastIndex = newHistory.length - 1;
            if (newHistory[lastIndex].role === 'agent') {
              newHistory[lastIndex] = {
                ...newHistory[lastIndex],
                content: newHistory[lastIndex].content + token
              };
            }
            return newHistory;
          });
        },

        // Handle Thinking Steps
        onSteps: (steps: ThinkingStep[]) => {
          setMessages((prev) => {
            const newHistory = [...prev];
            const lastIndex = newHistory.length - 1;
            if (newHistory[lastIndex].role === 'agent') {
              newHistory[lastIndex] = {
                ...newHistory[lastIndex],
                thinkingSteps: steps
              };
            }
            return newHistory;
          });
        },

        // Handle Completion
        onComplete: () => {
          setIsLoading(false);
          setMessages((prev) => {
            const newHistory = [...prev];
            const lastIndex = newHistory.length - 1;
            if (newHistory[lastIndex].role === 'agent') {
              newHistory[lastIndex] = {
                ...newHistory[lastIndex],
                isStreaming: false
              };
            }
            return newHistory;
          });
        },

        // Handle Errors
        onError: (err) => {
          console.error(err);
          setIsLoading(false);
          setMessages((prev) => {
            const newHistory = [...prev];
            const lastIndex = newHistory.length - 1;
            if (newHistory[lastIndex].role === 'agent') {
              newHistory[lastIndex] = {
                ...newHistory[lastIndex],
                content: newHistory[lastIndex].content + `\n\n[Error: ${err}]`,
                isStreaming: false
              };
            }
            return newHistory;
          });
        }
      },
      sessionIdRef.current,
      mode // Pass mode to API
    );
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
        h-full transition-all duration-300 ease-in-out overflow-hidden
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