import { useEffect, useRef } from 'react';
import type { Message } from '../../types/chat';
import MessageBubble from './MessageBubble';
import CruxLogoLoader from './CruxLogoLoader';

interface ChatStreamProps {
  messages: Message[];
  isLoading?: boolean;
  /** Ref to the external scroll container (in ChatPage) */
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  /** Current session ID — used to detect session switches */
  sessionId?: string | null;
}

const ChatStream = ({ messages, isLoading = false, scrollContainerRef, sessionId }: ChatStreamProps) => {
  const bottomRef = useRef<HTMLDivElement>(null);
  const isUserNearBottom = useRef(true);
  const prevMessageCount = useRef(messages.length);
  const prevSessionIdRef = useRef(sessionId);
  const isSessionSwitch = useRef(false);

  // Detect session switches — suppress auto-scroll on switch
  useEffect(() => {
    if (prevSessionIdRef.current !== sessionId) {
      isSessionSwitch.current = true;
      isUserNearBottom.current = false; // Don't auto-scroll on switch
      prevMessageCount.current = messages.length; // Reset count to prevent "new message" detection
      prevSessionIdRef.current = sessionId;
      // Clear the flag after render so streaming resumes auto-scroll behavior
      requestAnimationFrame(() => {
        isSessionSwitch.current = false;
      });
    }
  }, [sessionId, messages.length]);

  // Track scroll position on the external scroll container
  useEffect(() => {
    const el = scrollContainerRef?.current;
    if (!el) return;

    const handleScroll = () => {
      const threshold = 150;
      isUserNearBottom.current =
        el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, [scrollContainerRef]);

  // Auto-scroll only when user is near bottom, or when a new user message is sent
  useEffect(() => {
    // Skip auto-scroll during session switch (ChatPage restores saved position)
    if (isSessionSwitch.current) return;

    const isNewUserMessage =
      messages.length > prevMessageCount.current &&
      messages[messages.length - 1]?.role === 'user';
    prevMessageCount.current = messages.length;

    if (isUserNearBottom.current || isNewUserMessage) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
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