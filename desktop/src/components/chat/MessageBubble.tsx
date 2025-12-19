import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import CopyButton from '../common/CopyButton';

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';

  if (isUser) {
    // User Message: Colored Pill, Right Aligned, Max 60% Width
    return (
      <div className="flex w-full justify-end mb-6">
        <div className="
          max-w-[60%] px-5 py-3 rounded-[20px] text-base font-family-satoshi
          bg-[#CAE8BD] text-[#3D3D3A]
          dark:bg-[#3B3B3B] dark:text-white
          whitespace-pre-wrap 
        ">
          {message.content}
        </div>
      </div>
    );
  }

  // Agent Message: Plain Text, Left Aligned, Full Width
  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">
        <MarkdownRenderer content={message.content} />
      </div>

      {/* 
         Hide toolbar while streaming.
         Only show when isStreaming is undefined (old messages) or false (completed) 
      */}
      {!message.isStreaming && (
        <div className="mt-2 flex items-center justify-start animate-fade-in">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
};

export default MessageBubble;