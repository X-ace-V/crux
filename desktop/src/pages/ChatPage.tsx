import { useState } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import { sendMessageToAgent } from '../api/chatApi';
import type { Message } from '../types/chat';

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const isChatMode = messages.length > 0;

  const handleSendMessage = async (text: string) => {
    const userMsg: Message = { role: 'user', content: text };
    setMessages((prev) => [...prev, userMsg]);

    const responseText = await sendMessageToAgent(text);
    
    const agentMsg: Message = { role: 'agent', content: responseText };
    setMessages((prev) => [...prev, agentMsg]);
  };

  return (
    <div className="w-full h-full relative overflow-hidden bg-light-bg dark:bg-dark-bg">
      
      {/* 1. Chat Stream Layer */}
      {/* Absolute inset-0 fills the screen. pb-[140px] creates empty space at bottom for the input box */}
      {isChatMode && (
        <div className="absolute inset-0 overflow-y-auto no-scrollbar pb-[140px]">
           <ChatStream messages={messages} />
        </div>
      )}

      {/* 2. Input Container Layer */}
      {/* 
          - Chat Mode: 'bottom-0 pb-4' (Pinned to bottom)
          - Welcome Mode: 'top-1/2 -translate-y-1/2' (Pinned to center)
      */}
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
  );
};

export default ChatPage;