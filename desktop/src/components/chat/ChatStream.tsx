import { useEffect, useRef } from 'react';
import type { Message } from '../../types/chat';
import MessageBubble from './MessageBubble';
import ThinkingIndicator from './ThinkingIndicator';

interface ChatStreamProps {
  messages: Message[];
  isLoading?: boolean;
}

const ChatStream = ({ messages, isLoading = false }: ChatStreamProps) => {
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom when new messages OR loading state changes
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  return (
    // Outer container: Flex column, takes available space, hides scrollbar
    <div className="flex-1 w-full overflow-y-auto custom-scrollbar px-4">
      <div className="w-full max-w-[800px] mx-auto pt-8 pb-4">
        
        {messages.map((msg, index) => (
          <MessageBubble key={index} message={msg} />
        ))}

        {/* Render Thinking Indicator if loading */}
        {isLoading && <ThinkingIndicator />}
        
        {/* Invisible element to anchor scrolling to bottom */}
        <div ref={bottomRef} />
      </div>
    </div>
  );
};

export default ChatStream;