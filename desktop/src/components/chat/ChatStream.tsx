import { useEffect, useRef } from 'react';
import type { Message } from '../../types/chat';
import MessageBubble from './MessageBubble';
import CruxLogoLoader from './CruxLogoLoader';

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
    <div className="flex-1 w-full overflow-y-auto custom-scrollbar px-4">
      <div className="w-full max-w-200 mx-auto pt-8 pb-4">
        
        {/* Skeleton when loading previous conversation */}
        {isLoading && messages.length === 0 ? (
          <div className="flex flex-col gap-6">
            {/* Fake user bubble - right aligned */}
            <div className="flex justify-end">
              <div className="w-[30%] h-12 rounded-[20px] bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative">
                <div className="absolute inset-0 shimmer" />
              </div>
            </div>
            
            {/* Fake AI response - left aligned */}
            <div className="flex flex-col gap-2">
              {[100, 85, 90, 75, 95, 60, 80, 70, 88, 45].map((width, j) => (
                <div
                  key={j}
                  className="h-4 rounded bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative"
                  style={{ width: `${width}%` }}
                >
                  <div className="absolute inset-0 shimmer" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg, index) => (
              <MessageBubble key={index} message={msg} />
            ))}
            {isLoading && messages.length > 0 && messages[messages.length - 1].role === 'user' && (
              <CruxLogoLoader />
            )}
          </>
        )}
        
        <div ref={bottomRef} />
      </div>
    </div>
  );
};

export default ChatStream;