import { useState } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import { sendMessageToAgent } from '../api/chatApi';
import type { Message } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import { useEnvironment } from '../context/EnvironmentContext';



const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen } = useEnvironment();

  const isChatMode = messages.length > 0 || isLoading;

  const handleSendMessage = async (text: string) => {
    const userMsg: Message = { role: 'user', content: text };
    
    // 1. Initialize with isStreaming: true
    const agentMsg: Message = { role: 'agent', content: '', isStreaming: true };
    
    setMessages((prev) => [...prev, userMsg, agentMsg]);
    setIsLoading(true);

    await sendMessageToAgent(text, {
      onToken: (token) => {
        setIsLoading(false);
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
      onComplete: () => {
        setIsLoading(false);
        // 2. Mark streaming as finished so the button can appear
        setMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = { ...newHistory[lastIndex], isStreaming: false };
          }
          return newHistory;
        });
      },
      onError: (err) => {
        console.error(err);
        setIsLoading(false);
        setMessages((prev) => {
            const newHistory = [...prev];
            const lastIndex = newHistory.length - 1;
            if (newHistory[lastIndex].role === 'agent') {
                newHistory[lastIndex] = {
                    ...newHistory[lastIndex],
                    content: "Error connecting to server.",
                    isStreaming: false // Also stop streaming on error
                };
            }
            return newHistory;
        });
      }
    });
  };

//   return (
//     <div className="w-full h-full relative overflow-hidden bg-light-bg dark:bg-dark-bg">
      
//       {/* 1. Chat Stream Layer */}
//       {/* Absolute inset-0 fills the screen. pb-[140px] creates empty space at bottom for the input box */}
//       {isChatMode && (
//         <div 
//             className="absolute inset-0 overflow-y-auto custom-scrollbar pb-[140px]"
//             style={{
//             // "black" = Visible, "transparent" = Invisible
//             // 1. Keep fully visible until 150px from bottom (Top of input box)
//             // 2. Fade to invisible by 60px from bottom (Middle of input box)
//             maskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))',
//             WebkitMaskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))'
//           }}
//         >
//            <ChatStream messages={messages} isLoading={isLoading} />
//         </div>
//       )}

//       {/* 2. Input Container Layer */}
//       {/* 
//           - Chat Mode: 'bottom-0 pb-4' (Pinned to bottom)
//           - Welcome Mode: 'top-1/2 -translate-y-1/2' (Pinned to center)
//       */}
//       <div className={`
//         absolute left-0 w-full flex justify-center transition-all duration-500 ease-in-out
//         ${isChatMode 
//           ? 'bottom-0 pb-4' 
//           : 'top-1/2 -translate-y-1/2 -mt-10'
//         }
//       `}>
//         <WelcomeInput 
//           onSendMessage={handleSendMessage} 
//           isChatMode={isChatMode} 
//         />
//       </div>

//     </div>
//   );
// };

return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg">
      
      {/* 
        LEFT SIDE: Chat Area 
        - Full Width (w-full) when environment closed
        - 40% Width (w-[40%]) when environment open
      */}
      <div className={`
        relative h-full transition-all duration-300 ease-in-out flex flex-col
        ${isOpen ? 'w-[40%] border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : 'w-full'}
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
          ${isChatMode 
            ? 'bottom-0 pb-4' 
            : 'top-1/2 -translate-y-1/2 -mt-10'
          }
        `}>
          <WelcomeInput 
            onSendMessage={handleSendMessage} 
            isChatMode={isChatMode} 
          />
        </div>
      </div>

      {/* 
        RIGHT SIDE: Crux Environment 
        - 0 Width (w-0) when closed
        - 60% Width (w-[60%]) when open
      */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden
        ${isOpen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
      `}>
        <CruxEnvironment />
      </div>

    </div>
  );
};

export default ChatPage;