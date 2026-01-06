import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';

  if (isUser) {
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

  // Agent Message
  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      
      <div className="w-full font-family-satoshi">
        
        {/* 1. Render Thinking Process if logs exist */}
        {message.logs && message.logs.length > 0 && (
          <ThinkingProcess 
            logs={message.logs} 
            isStreaming={!!message.isStreaming}
          />
        )}

        {/* 2. Render Markdown Content (if any) */}
        {/* Only show renderer if there is actual text content */}
        {message.content && (
            <div className="animate-fade-in">
                <MarkdownRenderer content={message.content} />
            </div>
        )}
      </div>

      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start animate-fade-in">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
};

export default MessageBubble;