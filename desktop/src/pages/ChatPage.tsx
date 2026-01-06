// import { useState } from 'react';
// import WelcomeInput from '../components/chat/WelcomeInput';
// import ChatStream from '../components/chat/ChatStream';
// import { sendMessageToAgent } from '../api/chatApi';
// import type { Message } from '../types/chat';
// import CruxEnvironment from '../components/computer/CruxEnvironment';
// import { useEnvironment } from '../context/EnvironmentContext';



// const ChatPage = () => {
//   const [messages, setMessages] = useState<Message[]>([]);
//   const [isLoading, setIsLoading] = useState(false);
//   const { isOpen } = useEnvironment();

//   const isChatMode = messages.length > 0 || isLoading;

//   const handleSendMessage = async (text: string) => {
//     const userMsg: Message = { role: 'user', content: text };
    
//     // 1. Initialize with isStreaming: true
//     const agentMsg: Message = { role: 'agent', content: '', isStreaming: true };
    
//     setMessages((prev) => [...prev, userMsg, agentMsg]);
//     setIsLoading(true);

//     await sendMessageToAgent(text, {
//       onToken: (token) => {
//         setIsLoading(false);
//         setMessages((prev) => {
//           const newHistory = [...prev];
//           const lastIndex = newHistory.length - 1;
//           if (newHistory[lastIndex].role === 'agent') {
//             newHistory[lastIndex] = {
//               ...newHistory[lastIndex],
//               content: newHistory[lastIndex].content + token
//             };
//           }
//           return newHistory;
//         });
//       },
//       onComplete: () => {
//         setIsLoading(false);
//         // 2. Mark streaming as finished so the button can appear
//         setMessages((prev) => {
//           const newHistory = [...prev];
//           const lastIndex = newHistory.length - 1;
//           if (newHistory[lastIndex].role === 'agent') {
//             newHistory[lastIndex] = { ...newHistory[lastIndex], isStreaming: false };
//           }
//           return newHistory;
//         });
//       },
//       onError: (err) => {
//         console.error(err);
//         setIsLoading(false);
//         setMessages((prev) => {
//             const newHistory = [...prev];
//             const lastIndex = newHistory.length - 1;
//             if (newHistory[lastIndex].role === 'agent') {
//                 newHistory[lastIndex] = {
//                     ...newHistory[lastIndex],
//                     content: "Error connecting to server.",
//                     isStreaming: false // Also stop streaming on error
//                 };
//             }
//             return newHistory;
//         });
//       }
//     });
//   };

// return (
//     <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg">
      
//       {/* 
//         LEFT SIDE: Chat Area 
//         - Full Width (w-full) when environment closed
//         - 40% Width (w-[40%]) when environment open
//       */}
//       <div className={`
//         relative h-full transition-all duration-300 ease-in-out flex flex-col
//         ${isOpen ? 'w-[40%] border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : 'w-full'}
//       `}>
        
//         {isChatMode && (
//           <div 
//             className="absolute inset-0 overflow-y-auto custom-scrollbar pb-[140px]"
//             style={{
//               maskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))',
//               WebkitMaskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))'
//             }}
//           >
//              <ChatStream messages={messages} isLoading={isLoading} />
//           </div>
//         )}

//         <div className={`
//           absolute left-0 w-full flex justify-center transition-all duration-500 ease-in-out
//           ${isChatMode 
//             ? 'bottom-0 pb-4' 
//             : 'top-1/2 -translate-y-1/2 -mt-10'
//           }
//         `}>
//           <WelcomeInput 
//             onSendMessage={handleSendMessage} 
//             isChatMode={isChatMode} 
//           />
//         </div>
//       </div>

//       {/* 
//         RIGHT SIDE: Crux Environment 
//         - 0 Width (w-0) when closed
//         - 60% Width (w-[60%]) when open
//       */}
//       <div className={`
//         h-full transition-all duration-300 ease-in-out overflow-hidden
//         ${isOpen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
//       `}>
//         <CruxEnvironment />
//       </div>

//     </div>
//   );
// };

// export default ChatPage;


import { useState } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import type { Message } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import { simulateSearchResponse } from '../data/mockChatService';

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen, panelView } = useEnvironment();

  const isChatMode = messages.length > 0 || isLoading;
  
  // Helper to determine if we are in "Split Screen" mode (Computer Open)
  const isSplitScreen = isOpen && panelView === 'computer';
  
  // Helper to determine if we are in "Overlay" mode (Thoughts Open)
  const isOverlayOpen = isOpen && panelView === 'thoughts';

  const handleSendMessage = (text: string) => {
    simulateSearchResponse(text, setMessages, setIsLoading);
  };

  return (
    // Added 'relative' to container for absolute positioning of overlay
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">
      
      {/* 
        LEFT SIDE: Chat Area 
        - Only shrinks width if isSplitScreen (Computer) is true.
        - Stays w-full if Thoughts are open (Overlay mode).
      */}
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

        {/* Input Box - Remains centered in the "Left Side" container */}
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

      {/* 
        RIGHT SIDE A: Crux Environment (Split Screen)
        - Exists in the flex flow, pushes content.
      */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden
        ${isSplitScreen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
      `}>
         <CruxEnvironment />
      </div>

      {/* 
        RIGHT SIDE B: Thought Sidebar (Overlay)
        - Absolute positioning (overlays content).
        - Width set to 30% (Half of the 60% computer view).
        - Slides in from right.
      */}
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