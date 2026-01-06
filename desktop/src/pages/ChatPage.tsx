import { useState, useRef } from 'react'; // Added useRef for Session ID persistence if needed
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import { sendMessageToAgent } from '../api/chatApi'; // Using the real API now
import type { Message } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';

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
  const isOverlayOpen = isOpen && panelView === 'thoughts';

  const handleSendMessage = async (text: string) => {
    // 1. Add User Message
    const userMsg: Message = { role: 'user', content: text };
    
    // 2. Add Empty Agent Message with Loading State
    const agentMsg: Message = { role: 'agent', content: '', isStreaming: true, logs: [] };
    
    setMessages((prev) => [...prev, userMsg, agentMsg]);
    setIsLoading(true);

    // 3. Call Real Backend
    await sendMessageToAgent(
      text, 
      {
        // Handle Answer Token
        onToken: (token) => {
            setMessages((prev) => {
                const newHistory = [...prev];
                const lastIndex = newHistory.length - 1;
                // Only update if it's the agent message we just added
                if (newHistory[lastIndex].role === 'agent') {
                    newHistory[lastIndex] = {
                        ...newHistory[lastIndex],
                        content: newHistory[lastIndex].content + token
                    };
                }
                return newHistory;
            });
        },
        
        // Handle Search Logs (New Callback)
        onLogs: (newLogItems) => {
            setMessages((prev) => {
                const newHistory = [...prev];
                const lastIndex = newHistory.length - 1;
                if (newHistory[lastIndex].role === 'agent') {
                    // Logic: Append the new items to the existing logs
                    const currentLogs = newHistory[lastIndex].logs || [];
                    
                    // newLogItems comes from api as [ { step: 'searching', ... } ]
                    // We just concatenate them.
                    const updatedLogs = [...currentLogs, ...newLogItems];

                    newHistory[lastIndex] = {
                        ...newHistory[lastIndex],
                        logs: updatedLogs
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
                    newHistory[lastIndex] = { ...newHistory[lastIndex], isStreaming: false };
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
      sessionIdRef.current
    );
  };

  return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">
      
      <div className={`
        relative h-full transition-all duration-300 ease-in-out flex flex-col
        ${isSplitScreen ? 'w-[40%] border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : 'w-full'}
      `}>
        {isChatMode && (
          <div 
            className="absolute inset-0 overflow-y-auto custom-scrollbar pb-[140px]"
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

      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden
        ${isSplitScreen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
      `}>
         <CruxEnvironment />
      </div>

      <div className={`
        absolute top-0 right-0 h-full z-40
        w-[30%] min-w-[320px] 
        bg-light-bg dark:bg-dark-bg
        border-l border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
        shadow-2xl
        transition-transform duration-300 ease-in-out
        ${isOverlayOpen ? 'translate-x-0' : 'translate-x-full'}
      `}>
         <ThoughtSidebar />
      </div>

    </div>
  );
};

export default ChatPage;