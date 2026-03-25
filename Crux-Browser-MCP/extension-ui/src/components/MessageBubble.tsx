import type { Message } from '../types/chat';
import InlineSteps from './InlineSteps';
import CopyButton from './CopyButton';

interface Props {
  message: Message;
}

export default function MessageBubble({ message }: Props) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end mb-4 animate-fade-in">
        <div className="max-w-[75%] px-4 py-2.5 rounded-xl bg-accent-surface dark:bg-accent-dark-surface text-light-text-primary dark:text-white text-sm font-satoshi whitespace-pre-wrap break-words">
          {message.content}
        </div>
      </div>
    );
  }

  // Assistant message
  const hasBlocks = message.inlineBlocks && message.inlineBlocks.length > 0;

  return (
    <div className="mb-4 animate-fade-in text-light-text-primary dark:text-white">
      {hasBlocks ? (
        <InlineSteps
          blocks={message.inlineBlocks!}
          isStreaming={message.isStreaming}
        />
      ) : message.isStreaming ? (
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-medium font-satoshi animate-text-shimmer">
            Thinking
          </span>
        </div>
      ) : message.content ? (
        <div className="text-sm font-satoshi leading-relaxed">
          {message.content}
        </div>
      ) : null}

      {/* Copy button — only after streaming completes and there's content */}
      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start gap-2 animate-fade-in">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
}
