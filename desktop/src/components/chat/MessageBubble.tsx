import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';
import InlineSteps from './InlineSteps';
import McpAppCard from './McpAppCard';
import FileAttachmentGrid from '../uploads/FileAttachmentGrid';

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';

  if (isUser) {
    const hasAttachments = message.attachments && message.attachments.length > 0;
    const hasContent = !!message.content;

    return (
      <div className="flex flex-col w-full items-end mb-6">
        <div className="max-w-[60%] flex flex-col items-end gap-2">
          {/* Attachments grid — right-aligned with the message */}
          {hasAttachments && (
            <FileAttachmentGrid attachments={message.attachments!} />
          )}

          {/* Text bubble */}
          {hasContent && (
            <div className="
              px-5 py-3 rounded-[20px] text-base font-family-satoshi
              bg-accent-surface text-light-text-primary
              dark:bg-accent-dark-surface dark:text-white
              whitespace-pre-wrap
            ">
              {message.content}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Assistant Message — use InlineSteps if available, fallback to legacy rendering
  const hasInlineBlocks = message.inlineBlocks && message.inlineBlocks.length > 0;

  // Determine which mcpApps were rendered inline:
  // 1. Any generative_ui card with a markerId is always inline (MarkdownRenderer handles it)
  // 2. Any other card with a marker found in the text is inline
  const allText = hasInlineBlocks
    ? message.inlineBlocks!.filter(b => b.type === 'text').map(b => (b as { type: 'text'; content: string }).content).join('')
    : (message.content || '');
  const inlineRenderedIds = new Set<string>();
  if (message.mcpApps) {
    for (const app of message.mcpApps) {
      if (app.markerId) {
        // generative_ui cards with markers are always considered inline
        if (app.appType === 'generative_ui' || allText.includes(`{ui_card:${app.markerId}}`)) {
          inlineRenderedIds.add(app.id);
        }
      }
    }
  }
  // Cards without markers (or unmatched markers) still render in the fallback section
  const fallbackMcpApps = message.mcpApps?.filter(app => !inlineRenderedIds.has(app.id)) || [];
  // Split: web_search cards render ABOVE text, others render below
  const webSearchApps = fallbackMcpApps.filter(app => app.appType === 'web_search');
  const otherFallbackApps = fallbackMcpApps.filter(app => app.appType !== 'web_search');

  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">

        {hasInlineBlocks ? (
          <>
            {/* Inline stacked rendering: reasoning, tools, text in chronological order */}
            {/* webSearchApps are injected before the first text block inside InlineSteps */}
            <InlineSteps blocks={message.inlineBlocks!} isStreaming={message.isStreaming} mcpApps={message.mcpApps} webSearchApps={webSearchApps} />

            {/* Other MCP App cards without markers rendered after inline blocks */}
            {otherFallbackApps.length > 0 && (
              <div className="my-3 flex flex-col gap-3">
                {otherFallbackApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {/* Legacy: Thinking Process / Tool Activity indicator */}
            {((message.thinkingSteps && message.thinkingSteps.length > 0) || (message.isStreaming && message.activeToolCalls && message.activeToolCalls.length > 0)) && (
              <ThinkingProcess
                thinkingSteps={message.thinkingSteps || []}
                isStreaming={!!message.isStreaming}
                activeToolCalls={message.activeToolCalls}
              />
            )}

            {/* Web search cards — render ABOVE text content */}
            {webSearchApps.length > 0 && (
              <div className="my-3 flex flex-col gap-3">
                {webSearchApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}

            {/* Content */}
            {message.content && (
              <div className="animate-fade-in">
                <MarkdownRenderer content={message.content} />
              </div>
            )}

            {/* Other MCP App cards — render after content */}
            {otherFallbackApps.length > 0 && (
              <div className="my-3 flex flex-col gap-3">
                {otherFallbackApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom actions: Copy — only when streaming is complete */}
      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start gap-2 animate-fade-in">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
};

export default MessageBubble;