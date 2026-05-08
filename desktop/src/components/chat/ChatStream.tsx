import { useEffect, useRef, memo} from 'react';
import type { Message } from '../../types/chat';
import MessageBubble from './MessageBubble';
import CruxLogoLoader from './CruxLogoLoader';

interface ChatStreamProps {
  messages: Message[];
  isLoading?: boolean;
  /** Ref to the external scroll container managed by ChatPage. */
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  /** Current session ID, used to suppress auto-scroll during session switches. */
  sessionId?: string | null;
  /** Skip the first mount-time auto-scroll while ChatPage restores a saved scrollTop. */
  suppressInitialAutoScroll?: boolean;
}

const ChatStream = ({ messages, isLoading = false, scrollContainerRef, sessionId, suppressInitialAutoScroll = false }: ChatStreamProps) => {
  const bottomRef = useRef<HTMLDivElement>(null);
  const isUserNearBottom = useRef(!suppressInitialAutoScroll);
  const skipInitialAutoScroll = useRef(suppressInitialAutoScroll);
  const prevMessageCount = useRef(messages.length);
  const prevSessionIdRef = useRef(sessionId);
  const isSessionSwitch = useRef(false);

  // Let ChatPage restore the saved scroll position before streaming resumes auto-scroll.
  useEffect(() => {
    if (prevSessionIdRef.current !== sessionId) {
      isSessionSwitch.current = true;
      isUserNearBottom.current = false;
      prevMessageCount.current = messages.length;
      prevSessionIdRef.current = sessionId;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          isSessionSwitch.current = false;
        });
      });
    }
  }, [sessionId, messages.length]);

  // Follow the external scroll container so the chat view can decide when auto-scroll is still welcome.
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

  // Keep new user messages visible, but do not yank the viewport away from someone reading history.
  useEffect(() => {
    if (skipInitialAutoScroll.current || isSessionSwitch.current) {
      skipInitialAutoScroll.current = false;
      prevMessageCount.current = messages.length;
      return;
    }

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
        {isLoading && messages.length === 0 ? (
          <div className="flex flex-col gap-6">
            <div className="flex justify-end">
              <div className="w-[30%] h-12 rounded-[20px] bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative">
                <div className="absolute inset-0 shimmer" />
              </div>
            </div>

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
            {messages.map((msg, index) => {
              const messageKey = msg.messageId || `${msg.role}-${index}`;
              return (
                <div key={messageKey} data-chat-message-key={messageKey}>
                  <MessageBubble message={msg} />
                </div>
              );
            })}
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

export default memo(ChatStream);
