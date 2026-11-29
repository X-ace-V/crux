import { memo, useMemo } from 'react';
import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';
import InlineSteps from './InlineSteps';
import McpAppCard from './McpAppCard';
import FileAttachmentGrid from '../uploads/FileAttachmentGrid';
import OpenInOfficePill from '../common/OpenInOfficePill';
import { useWorkspace } from '../../context/WorkspaceContext';
import { fetchFileNativePath, downloadSessionFile } from '../../api/workspaceApi';
import { stripDuplicateUiCardMarkers } from './stripDuplicateMarkers';
import { collectOfficeFiles, type OfficeFileRef } from './officeFileCollector';
import { RemotionGroupProvider } from './interactive-ui-cards/RemotionGroupContext';

export type { OfficeFileRef };

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';
  const { sessionId, runtime } = useWorkspace();

  // Strip duplicate `{ui_card:X}` markers across all text blocks of this
  // message before rendering. This is the frontend safety net for cases
  // where the backend dedup didn't catch a duplicate (e.g. duplicates split
  // across two SDK text parts that the backend processes independently).
  // Computed unconditionally so it sits before the isUser early return,
  // satisfying the rules of hooks. For user messages it's a no-op.
  const cleanedInlineBlocks = useMemo(
    () => (message.inlineBlocks ? stripDuplicateUiCardMarkers(message.inlineBlocks) : message.inlineBlocks),
    [message.inlineBlocks],
  );

  const officeFiles = useMemo(() => collectOfficeFiles(message), [message]);

  // A Remotion card is "renderable" when it carries source we can compile locally
  // (files or sourceCode). A "pure-error" card reports renderStatus 'error' from
  // the remote tool AND has no local source — it can only ever show the remote's
  // error text. When the SAME message already has a renderable Remotion card, hide
  // those pure-error siblings so the user sees only the working video card(s).
  const suppressedAppIds = useMemo(() => {
    const ids = new Set<string>();
    const inlineApps = (cleanedInlineBlocks || [])
      .filter((b) => b.type === 'mcp_card')
      .map((b) => (b as { app?: { id?: string } }).app)
      .filter(Boolean) as NonNullable<Message['mcpApps']>;
    const apps = [...inlineApps, ...(message.mcpApps || [])];
    // A Remotion card can only render a video if it carries REAL source: a file
    // whose name is a source extension, or raw sourceCode. A card whose `files`
    // are all non-source (e.g. a stray { title: "..." } from a malformed call)
    // can never compile, so it's junk.
    const SOURCE_EXT = /\.(tsx|jsx|ts|js)$/i;
    const isRenderable = (a: { appType?: string; files?: Record<string, string>; sourceCode?: string }) =>
      a.appType === 'remotion'
      && (
        (!!a.sourceCode && a.sourceCode.trim().length > 0)
        || (!!a.files && Object.keys(a.files).some((k) => SOURCE_EXT.test(k)))
      );
    if (!apps.some(isRenderable)) return ids;
    // A real video exists in this message → hide every junk (non-renderable)
    // Remotion card so only the working video(s) remain.
    for (const a of apps) {
      if (a.appType === 'remotion' && !isRenderable(a) && a.id) {
        ids.add(a.id);
      }
    }
    return ids;
  }, [cleanedInlineBlocks, message.mcpApps]);

  const displayInlineBlocks = useMemo(
    () => (cleanedInlineBlocks
      ? cleanedInlineBlocks.filter(
          (b) => !(b.type === 'mcp_card' && suppressedAppIds.has((b as { app?: { id?: string } }).app?.id || '')),
        )
      : cleanedInlineBlocks),
    [cleanedInlineBlocks, suppressedAppIds],
  );

  if (isUser) {
    const hasAttachments = message.attachments && message.attachments.length > 0;
    const hasContent = !!message.content;

    return (
      <div className="flex flex-col w-full items-end mb-6">
        <div className="max-w-[60%] flex flex-col items-end gap-2">
          {hasAttachments && (
            <FileAttachmentGrid attachments={message.attachments!} />
          )}

          {hasContent && (
            <>
              <div className="
                glass-surface
                px-5 py-3 rounded-[20px] text-base font-family-satoshi
                bg-accent-surface text-light-text-primary
                dark:bg-accent-dark-surface dark:text-white
                whitespace-pre-wrap
              ">
                {message.content}
              </div>
              <div className="flex items-center justify-end px-1">
                <CopyButton text={message.content} />
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const hasInlineBlocks = message.inlineBlocks && message.inlineBlocks.length > 0;

  // Cards that render inline should not be repeated in the fallback card section below.
  const allText = hasInlineBlocks
    ? displayInlineBlocks!.filter(b => b.type === 'text').map(b => (b as { type: 'text'; content: string }).content).join('')
    : (message.content || '');
  const inlineRenderedIds = new Set<string>();
  if (message.mcpApps) {
    // Mark apps rendered via mcp_card inline blocks
    if (hasInlineBlocks) {
      for (const block of displayInlineBlocks!) {
        if (block.type === 'mcp_card') {
          inlineRenderedIds.add(block.app.id);
        }
      }
    }
    // Mark apps rendered via {ui_card:markerId} markers in text
    for (const app of message.mcpApps) {
      if (app.markerId) {
        if (app.appType === 'generative_ui' || allText.includes(`{ui_card:${app.markerId}}`)) {
          inlineRenderedIds.add(app.id);
        }
      }
    }
  }

  const fallbackMcpApps = message.mcpApps?.filter(app => !inlineRenderedIds.has(app.id) && !suppressedAppIds.has(app.id)) || [];
  // Web-search cards stay above the text body; the rest render after it.
  const webSearchApps = fallbackMcpApps.filter(app => app.appType === 'web_search');
  const otherFallbackApps = fallbackMcpApps.filter(app => app.appType !== 'web_search');

  return (
    <RemotionGroupProvider>
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">
        {hasInlineBlocks ? (
          <>
            <InlineSteps blocks={displayInlineBlocks!} isStreaming={message.isStreaming} mcpApps={message.mcpApps} webSearchApps={webSearchApps} />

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
            {((message.thinkingSteps && message.thinkingSteps.length > 0) || (message.isStreaming && message.activeToolCalls && message.activeToolCalls.length > 0)) && (
              <ThinkingProcess
                thinkingSteps={message.thinkingSteps || []}
                isStreaming={!!message.isStreaming}
                activeToolCalls={message.activeToolCalls}
              />
            )}

            {webSearchApps.length > 0 && (
              <div className="my-3 flex flex-col gap-3">
                {webSearchApps.map((app) => (
                  <McpAppCard key={app.id} app={app} />
                ))}
              </div>
            )}

            {message.content && (
              <div className="animate-fade-in">
                <MarkdownRenderer content={message.content} mcpApps={message.mcpApps} isStreaming={message.isStreaming} />
              </div>
            )}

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

      {!message.isStreaming && (message.content || officeFiles.length > 0) && (
        <div className="mt-2 flex items-center justify-start gap-2 flex-wrap animate-fade-in">
          {message.content && <CopyButton text={message.content} />}
          {officeFiles.map((f) => (
            <OpenInOfficePill
              key={f.path}
              absolutePath={f.isAbsolute ? f.path : null}
              variant={f.variant}
              size="sm"
              // Cloud: the file lives on the remote device — there's no local
              // path to open, so the pill downloads it instead (then the user
              // opens it from their machine).
              downloadMode={runtime === 'cloud'}
              onDownload={() => {
                if (!sessionId) return;
                const lookup = f.isAbsolute ? (f.path.split(/[\\/]/).pop() || f.path) : f.path;
                return downloadSessionFile(sessionId, lookup);
              }}
              // Always pass a resolver so the pill has a fallback when an
              // absolute capture is truncated (regex can't span unquoted
              // spaces, e.g. paths through "Application Support"). For
              // absolutes we look up by basename; for relatives we keep the
              // original path. Backend resolveSessionRoots tries folder then
              // sandbox so either form hits the real file.
              onBeforeOpen={async () => {
                if (!sessionId) return null;
                const lookup = f.isAbsolute
                  ? (f.path.split(/[\\/]/).pop() || f.path)
                  : f.path;
                const { absolutePath } = await fetchFileNativePath(sessionId, lookup);
                return absolutePath;
              }}
            />
          ))}
        </div>
      )}

      {/* Interruption marker: backend flipped status='interrupted' after an
          OPENCODE_CRASHED *or* a provider error (rate limit, quota, etc.).
          Generic copy here — the specific cause is conveyed by the error
          banner at the top of the chat page. */}
      {message.status === 'interrupted' && (
        <div className="mt-2 flex items-center gap-1.5 text-xs text-light-text-tertiary dark:text-dark-text-tertiary font-family-satoshi animate-fade-in">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <span>Response interrupted. See the banner above for details.</span>
        </div>
      )}
    </div>
    </RemotionGroupProvider>
  );
};

export default memo(MessageBubble);
