import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';
import McpAppCard from './McpAppCard';
import { useEnvironment } from '../../context/EnvironmentContext';
import FileAttachmentGrid from '../uploads/FileAttachmentGrid';

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';
  const { openThoughts } = useEnvironment();

  if (isUser) {
    return (
      <div className="flex flex-col w-full items-end mb-6">
        {/* Render Attachments Grid ABOVE the text bubble */}
        {message.attachments && message.attachments.length > 0 && (
          <div className="mb-2 mr-1">
             <FileAttachmentGrid attachments={message.attachments} />
          </div>
        )}

        {/* Only render text bubble if there is content */}
        {message.content && (
          <div className="
            max-w-[60%] px-5 py-3 rounded-[20px] text-base font-family-satoshi
            bg-accent-surface text-light-text-primary
            dark:bg-accent-dark-surface dark:text-white
            whitespace-pre-wrap
          ">
            {message.content}
          </div>
        )}
      </div>
    );
  }

  // Assistant Message
  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">

        {/* Render Thinking Process / Tool Activity indicator */}
        {((message.thinkingSteps && message.thinkingSteps.length > 0) || (message.isStreaming && message.activeToolCalls && message.activeToolCalls.length > 0)) && (
          <ThinkingProcess
            thinkingSteps={message.thinkingSteps || []}
            isStreaming={!!message.isStreaming}
            onThinkingClick={() => {
              openThoughts(message.fullThinkingHistory || message.thinkingSteps || []);
            }}
            activeToolCalls={message.activeToolCalls}
          />
        )}

        {/* Render MCP App cards (Excalidraw, etc.) inline */}
        {message.mcpApps && message.mcpApps.length > 0 && (
          <div className="my-3 flex flex-col gap-3">
            {message.mcpApps.map((app) => (
              <McpAppCard key={app.id} app={app} />
            ))}
          </div>
        )}

        {/* Render Content */}
        {message.content && (
          <div className="animate-fade-in">
            <MarkdownRenderer content={message.content} />
          </div>
        )}
      </div>

      {/* Bottom actions: Copy */}
      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start gap-2 animate-fade-in">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
};

export default MessageBubble;