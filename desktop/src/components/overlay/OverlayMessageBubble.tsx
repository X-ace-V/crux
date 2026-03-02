import type { Message } from '../../types/chat';

interface OverlayMessageBubbleProps {
  message: Message;
}

const OverlayMessageBubble = ({ message }: OverlayMessageBubbleProps) => {
  const isUser = message.role === 'user';

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} mb-2`}>
      <div
        className={`
          max-w-[85%] px-3 py-2 rounded-2xl text-sm font-family-satoshi leading-relaxed
          ${isUser
            ? 'bg-white/20 dark:bg-white/10 text-light-text-primary dark:text-white'
            : 'bg-white/10 dark:bg-white/5 text-light-text-primary dark:text-white/90'
          }
          ${message.isStreaming ? 'opacity-80' : ''}
        `}
      >
        <p className="whitespace-pre-wrap break-words">{message.content || (message.isStreaming ? '...' : '')}</p>
      </div>
    </div>
  );
};

export default OverlayMessageBubble;
