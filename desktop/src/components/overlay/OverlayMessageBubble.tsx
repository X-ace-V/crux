import { memo, useMemo } from 'react';
import type { Message } from '../../types/chat';
import MarkdownRenderer from '../chat/MarkdownRenderer';
import InlineSteps from '../chat/InlineSteps';
import McpAppCard from '../chat/McpAppCard';
import { stripDuplicateUiCardMarkers } from '../chat/stripDuplicateMarkers';
import CopyButton from '../common/CopyButton';
import EnterIcon from '../../assets/enter.svg';

interface OverlayMessageBubbleProps {
  message: Message;
  /** When true (default), apply overlay-markdown-compact — smaller font,
   *  tighter margins, capped image/card sizes — suitable for the floating
   *  response box. Live Assist passes false so its chat matches desktop. */
  compact?: boolean;
}

const OverlayMessageBubble = ({ message, compact = true }: OverlayMessageBubbleProps) => {
  const isUser = message.role === 'user';
  const content = message.content || (message.isStreaming ? '...' : '');
  const attachmentCount = message.attachments?.length || 0;

  // Strip duplicate `{ui_card:X}` markers across all text blocks of this
  // message before rendering. Same safety net as desktop MessageBubble.
  // Computed unconditionally so it sits before the isUser early return.
  const cleanedInlineBlocks = useMemo(
    () => (message.inlineBlocks ? stripDuplicateUiCardMarkers(message.inlineBlocks) : message.inlineBlocks),
    [message.inlineBlocks],
  );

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
            bg-white/20 text-white
          `}>
            <p className="whitespace-pre-wrap wrap-break-word">{content}</p>
          </div>
        </div>
      </div>
    );
  }

  // Assistant message — use InlineSteps for rich rendering (same as desktop)
  const hasInlineBlocks = message.inlineBlocks && message.inlineBlocks.length > 0;

  // Determine inline-rendered vs fallback mcpApps (same logic as desktop MessageBubble)
  const allText = hasInlineBlocks
    ? cleanedInlineBlocks!.filter(b => b.type === 'text').map(b => (b as { type: 'text'; content: string }).content).join('')
    : (content || '');
  const inlineRenderedIds = new Set<string>();
  if (message.mcpApps) {
    for (const app of message.mcpApps) {
      if (app.markerId) {
        if (app.appType === 'generative_ui' || allText.includes(`{ui_card:${app.markerId}}`)) {
          inlineRenderedIds.add(app.id);
        }
      }
    }
  }
  const fallbackMcpApps = message.mcpApps?.filter(app => !inlineRenderedIds.has(app.id)) || [];
  const webSearchApps = fallbackMcpApps.filter(app => app.appType === 'web_search');
  const otherFallbackApps = fallbackMcpApps.filter(app => app.appType !== 'web_search');

  return (
    <div className={`mb-2 text-sm font-family-satoshi text-white/90 ${message.isStreaming ? 'opacity-80' : ''}`}>
      <div className={`overlay-markdown ${compact ? 'overlay-markdown-compact' : ''}`}>
        {hasInlineBlocks ? (
          <>
            <InlineSteps
              blocks={cleanedInlineBlocks!}
              isStreaming={message.isStreaming}
              mcpApps={message.mcpApps}
              webSearchApps={webSearchApps}
            />
            {otherFallbackApps.length > 0 && (
              <div className="my-2 flex flex-col gap-2">
                {otherFallbackApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {webSearchApps.length > 0 && (
              <div className="my-2 flex flex-col gap-2">
                {webSearchApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}
            <MarkdownRenderer content={content} />
            {/* Inline streaming cursor — visible only while tokens are still
                arriving so the user can see real-time generation. */}
            {message.isStreaming && (
              <span
                className="inline-block w-[3px] h-3 ml-0.5 align-baseline bg-white/80 animate-pulse"
                aria-hidden="true"
              />
            )}
            {otherFallbackApps.length > 0 && (
              <div className="my-2 flex flex-col gap-2">
                {otherFallbackApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Copy button — show when streaming is complete */}
      {!message.isStreaming && message.content && (
        <div className="mt-1 flex items-center overlay-copy-btn">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
};

export default memo(OverlayMessageBubble);
