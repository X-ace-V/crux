import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';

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
        ">
          {message.content}
        </div>
      </div>
    );
  }

  // Agent Message: Plain Text, Left Aligned, Full Width
  return (
    <div className="flex w-full justify-start mb-6">
      <div className="w-full font-family-satoshi leading-relaxed">
        <MarkdownRenderer content={message.content} />
      </div>
    </div>
  );
};

export default MessageBubble;