import { useChat } from '../context/ChatContext';
import { useAutoScroll } from '../hooks/useAutoScroll';
import MessageBubble from './MessageBubble';

export default function ChatView() {
  const { messages } = useChat();
  const { containerRef, handleScroll } = useAutoScroll([messages]);

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto custom-scrollbar px-4 pt-4 pb-2"
    >
      <div className="max-w-full">
        {messages.map((msg) => (
          <MessageBubble key={msg.id} message={msg} />
        ))}
      </div>
    </div>
  );
}
