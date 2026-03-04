import type { Message } from '../../types/chat';
import MarkdownRenderer from '../chat/MarkdownRenderer';
import EnterIcon from '../../assets/enter.svg';

interface OverlayMessageBubbleProps {
  message: Message;
}

const OverlayMessageBubble = ({ message }: OverlayMessageBubbleProps) => {
  const isUser = message.role === 'user';
  const content = message.content || (message.isStreaming ? '...' : '');
  const attachmentCount = message.attachments?.length || 0;

  if (isUser) {
    return (
      <div className="mb-2">
        {/* Attachment indicator above user bubble */}
        {attachmentCount > 0 && (
          <div className="flex items-center justify-end gap-1.5 mb-1 pr-1">
            <img src={EnterIcon} alt="" className="w-3 h-3" style={{ filter: 'brightness(0) saturate(100%) invert(55%)' }} />
            <span className="text-[11px] font-family-satoshi" style={{ color: '#808080' }}>
              {attachmentCount} {attachmentCount === 1 ? 'file' : 'files'} attached
            </span>
          </div>
        )}
        <div className="flex justify-end">
          <div className={`
            max-w-[85%] px-3 py-2 rounded-2xl text-sm font-family-satoshi leading-relaxed
            bg-white/20 dark:bg-white/10 text-light-text-primary dark:text-white
          `}>
            <p className="whitespace-pre-wrap wrap-break-word">{content}</p>
          </div>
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
