import { memo, useMemo } from 'react';
import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';
import InlineSteps from './InlineSteps';
import McpAppCard from './McpAppCard';
import FileAttachmentGrid from '../uploads/FileAttachmentGrid';
import OpenInOfficePill, { detectOfficeVariant, type OfficeVariant } from '../common/OpenInOfficePill';
import { useCowork } from '../../context/CoworkContext';
import { fetchFileNativePath } from '../../api/coworkApi';
import { stripDuplicateUiCardMarkers } from './stripDuplicateMarkers';

export interface OfficeFileRef {
  path: string;
  isAbsolute: boolean;
  variant: OfficeVariant;
}

/**
 * Scan a string for any substring that looks like an Office file path.
 * Matches absolute paths (C:\foo\bar.docx, /home/u/file.xlsx), relative paths,
 * and bare filenames — agents vary in how they pass the target: top-level
 * `filePath` input, embedded in a bash command, or surfaced only in the
 * cleaned `detail` string.
 *
 * The trailing `(?![\w.])` forces the Office extension to be terminal, so
 * `hello.docx.json` doesn't produce a false `.docx` match.
 */
const OFFICE_EXT_RE = /([A-Za-z]:[\\/][^\s'"<>|*?]+?|\/[^\s'"<>|*?]+?|[^\s'"<>|*?\\/]+?)\.(docx|xlsx|pptx|doc|xls|ppt)(?![\w.])/gi;

/**
 * Cap scanned strings. File paths are short; anything larger is a content
 * blob (base64, full document bodies) that shouldn't be searched. This keeps
 * the scan cheap and avoids stray `.docx` substrings inside binary payloads.
 */
const MAX_SCAN_LEN = 50000;

/**
 * Only these `input` keys legitimately carry file paths. Skills sometimes
 * pack additional prose fields (descriptions, task briefings, sub-agent
 * instructions) that may reference unrelated Office formats for context —
 * scanning them produces phantom pills. Known path-bearing keys only.
 */
const PATH_INPUT_KEYS = ['filePath', 'path', 'command', 'output_path', 'outputPath', 'savePath', 'save_path', 'destination', 'dest', 'target', 'file', 'filename', 'fileName'] as const;

const isAbsolutePath = (p: string): boolean =>
  /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');

const stripQuotes = (p: string): string => p.replace(/^['"`]|['"`]$/g, '').trim();

const scanForOfficePaths = (value: unknown, sink: string[]) => {
  if (typeof value !== 'string' || !value) return;
  if (value.length > MAX_SCAN_LEN) return;
  for (const m of value.matchAll(OFFICE_EXT_RE)) {
    sink.push(stripQuotes(m[0]));
  }
};

/**
 * Walks a message's tool inline blocks and returns unique Office files
 * produced or touched by this message. Absolute paths come through as-is;
 * relative paths are resolved to absolute lazily at click time.
 */
const collectOfficeFiles = (message: Message): OfficeFileRef[] => {
  const seenByBase = new Map<string, OfficeFileRef>();
  const raw: string[] = [];

  if (message.inlineBlocks) {
    for (const block of message.inlineBlocks) {
      if (block.type === 'tools') {
        for (const item of block.items) {
          if (item.input) {
            for (const key of PATH_INPUT_KEYS) {
              scanForOfficePaths(item.input[key], raw);
            }
          }
          scanForOfficePaths(item.detail, raw);
        }
      } else if (block.type === 'text') {
        // Agent's own prose often names the file it just created — e.g.
        // "Saved as GPT-5.5_Capabilities.pptx in your workspace". Scanning
        // here catches skills whose tool input hides the path in a heredoc
        // or non-standard field we'd otherwise miss.
        scanForOfficePaths(block.content, raw);
      }
    }
  }
  scanForOfficePaths(message.content, raw);

  for (const candidate of raw) {
    const variant = detectOfficeVariant(candidate);
    if (!variant) continue;
    const base = candidate.split(/[\\/]/).pop()!.toLowerCase();
    const absolute = isAbsolutePath(candidate);
    const existing = seenByBase.get(base);
    // Prefer absolute over relative when both are seen for the same file.
    if (!existing || (absolute && !existing.isAbsolute)) {
      seenByBase.set(base, { path: candidate, isAbsolute: absolute, variant });
    }
  }
  return Array.from(seenByBase.values());
};

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';
  const { sessionId } = useCowork();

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

  const hasInlineBlocks = message.inlineBlocks && message.inlineBlocks.length > 0;

  // Cards that render inline should not be repeated in the fallback card section below.
  const allText = hasInlineBlocks
    ? cleanedInlineBlocks!.filter(b => b.type === 'text').map(b => (b as { type: 'text'; content: string }).content).join('')
    : (message.content || '');
  const inlineRenderedIds = new Set<string>();
  if (message.mcpApps) {
    // Mark apps rendered via mcp_card inline blocks
    if (hasInlineBlocks) {
      for (const block of cleanedInlineBlocks!) {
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

  const fallbackMcpApps = message.mcpApps?.filter(app => !inlineRenderedIds.has(app.id)) || [];
  // Web-search cards stay above the text body; the rest render after it.
  const webSearchApps = fallbackMcpApps.filter(app => app.appType === 'web_search');
  const otherFallbackApps = fallbackMcpApps.filter(app => app.appType !== 'web_search');

  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">
        {hasInlineBlocks ? (
          <>
            <InlineSteps blocks={cleanedInlineBlocks!} isStreaming={message.isStreaming} mcpApps={message.mcpApps} webSearchApps={webSearchApps} />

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
                <MarkdownRenderer content={message.content} />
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
              onBeforeOpen={f.isAbsolute ? undefined : async () => {
                if (!sessionId) return null;
                const { absolutePath } = await fetchFileNativePath(sessionId, f.path);
                return absolutePath;
              }}
            />
          ))}
        </div>
      )}

      {/* Crash marker: the backend flipped status='interrupted' after an
          OPENCODE_CRASHED event; render a muted footer so the user knows
          the reply ended involuntarily (vs. a clean completion). */}
      {message.status === 'interrupted' && (
        <div className="mt-2 flex items-center gap-1.5 text-xs text-light-text-tertiary dark:text-dark-text-tertiary font-family-satoshi animate-fade-in">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <span>Response interrupted — the AI server crashed mid-reply.</span>
        </div>
      )}
    </div>
  );
};

export default memo(MessageBubble);
