import type { Message } from '../../types/chat';
import MarkdownRenderer from '../chat/MarkdownRenderer';

interface OverlayMessageBubbleProps {
  message: Message;
}

const OverlayMessageBubble = ({ message }: OverlayMessageBubbleProps) => {
  const isUser = message.role === 'user';
  const content = message.content || (message.isStreaming ? '...' : '');

  if (isUser) {
    return (
      <div className="flex justify-end mb-2">
        <div className={`
          max-w-[85%] px-3 py-2 rounded-2xl text-sm font-family-satoshi leading-relaxed
          bg-white/20 dark:bg-white/10 text-light-text-primary dark:text-white
        `}>
          <p className="whitespace-pre-wrap break-words">{content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`mb-2 text-sm font-family-satoshi text-light-text-primary dark:text-white/90 ${message.isStreaming ? 'opacity-80' : ''}`}>
      <div className="overlay-markdown">
        <MarkdownRenderer content={content} />
      </div>
    </div>
  );
};

export default OverlayMessageBubble;
