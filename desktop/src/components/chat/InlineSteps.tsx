import { useState, memo} from 'react';
import FadeClip from '../common/FadeClip';
import type { InlineBlock, ThinkingStep, McpAppData } from '../../types/chat';
import { useTheme } from '../../context/ThemeContext';
import MarkdownRenderer from './MarkdownRenderer';
import McpAppCard from './McpAppCard';
import CruxLogoLoader from './CruxLogoLoader';
import { getToolDisplayLabel } from '../workspace/tools/getToolDisplayLabel';
import ImageLightbox from '../uploads/ImageLightbox';
import { getUploadedImageUrl } from '../../api/workspaceApi';
import ChevronDown from '../../assets/chevron-down.svg';
import ChevronDownWhite from '../../assets/chevron-down-white.svg';

// In the overlay the surface is always dark (frosted glass over the desktop),
// regardless of the app's light/dark theme, so the chevron must be white there.
const isOverlayDoc = () =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('overlay');

interface InlineStepsProps {
  blocks: InlineBlock[];
  isStreaming?: boolean;
  mcpApps?: McpAppData[];
  webSearchApps?: McpAppData[];
}

const ReasoningSection = ({
  steps,
  isStreaming,
  isLastBlock,
}: {
  steps: ThinkingStep[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const { theme } = useTheme();
  const chevronIcon = (theme === 'dark' || isOverlayDoc()) ? ChevronDownWhite : ChevronDown;

  if (steps.length === 0) return null;

  const latestStep = steps[steps.length - 1];
  const headerTitle = latestStep?.title && latestStep.title !== 'Thinking'
    ? latestStep.title
    : 'Thinking';

  // Only the trailing reasoning block should shimmer while the assistant is still producing it.
  const isActivelyStreaming = isStreaming && isLastBlock;

  return (
    <div>
      <button
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`
          flex items-center gap-1.5 text-sm font-medium font-family-satoshi cursor-pointer
          hover:opacity-70 transition-opacity
          text-[#808080] dark:text-[#808080]
          ${isActivelyStreaming ? 'animate-text-shimmer' : ''}
        `}
      >
        {headerTitle}
        <img
          src={chevronIcon}
          alt=""
          className={`w-3 h-3 opacity-60 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
        />
      </button>

      {isExpanded && (
        <div className="mt-2 ml-4 flex flex-col gap-1.5">
          {steps.map((step) => (
            <div key={step.id} className="flex flex-col gap-1">
              {step.title !== headerTitle && (
                <span className="text-xs font-medium text-[#808080] dark:text-[#808080]">
                  {step.title}
                </span>
              )}
              {step.subEvents.map((sub, i) => (
                <span key={i} className="text-xs text-[#808080] dark:text-[#808080] leading-relaxed">
                  {sub.text || ''}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/** Binary / blob keys to always hide from display */
const BLOB_KEYS = new Set(['base64Data', 'base64', 'screenshot', 'image', 'imageData']);

/** Clean a value for display — truncate huge strings, skip blobs */
const cleanDisplayValue = (key: string, val: unknown): string | null => {
  if (BLOB_KEYS.has(key) && typeof val === 'string' && val.length > 200) return `[${val.length} chars]`;
  if (typeof val === 'string') return val.length > 500 ? val.slice(0, 500) + '...' : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val === null || val === undefined) return null;
  try { const s = JSON.stringify(val); return s.length > 500 ? s.slice(0, 500) + '...' : s; } catch { return String(val); }
};

/**
 * Compute extra input fields that aren't already shown in the one-line detail.
 * Returns key-value pairs to display, or empty array if nothing extra.
 */
const getExtraFields = (
  input: Record<string, any>,
  detail: string,
): { key: string; value: string }[] => {
  const extras: { key: string; value: string }[] = [];
  for (const [key, val] of Object.entries(input)) {
    // Skip the key whose value is already represented by the detail text
    const strVal = typeof val === 'string' ? val : '';
    if (detail && strVal && (
      detail === strVal ||
      detail.endsWith(strVal) ||
      strVal.endsWith(detail) ||
      detail.includes(strVal.split(/[/\\]/).pop() || '___') // cleaned path match
    )) continue;

    const display = cleanDisplayValue(key, val);
    if (display !== null) extras.push({ key, value: display });
  }
  return extras;
};

const ToolItemRow = ({
  item,
  isActivelyStreaming,
}: {
  item: { name: string; status: string; id: string; detail?: string; input?: Record<string, any>; screenshotImageId?: string };
  isActivelyStreaming: boolean;
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showLightbox, setShowLightbox] = useState(false);
  const { theme } = useTheme();
  const chevronIcon = (theme === 'dark' || isOverlayDoc()) ? ChevronDownWhite : ChevronDown;

  const detailText = item.detail || '';
  // Bash detail is the full shell command — never mask/clip it. The command is
  // the whole point of the row, so it wraps in full instead of fading to one
  // line like a file path or URL would.
  const isBash = (item.name || '').toLowerCase() === 'bash';
  const extraFields = item.input ? getExtraFields(item.input, detailText) : [];
  const needsExpand = extraFields.length > 0;
  const screenshotUrl = item.screenshotImageId ? getUploadedImageUrl(item.screenshotImageId) : '';

  return (
    <div>
      <div
        className={`
          flex gap-1.5 text-sm font-medium font-family-satoshi
          ${isBash ? 'items-start' : 'items-center'}
          text-[#808080] dark:text-[#808080]
          ${isActivelyStreaming ? 'animate-text-shimmer' : ''}
          ${needsExpand ? 'cursor-pointer hover:opacity-70 transition-opacity' : ''}
        `}
        onClick={needsExpand ? () => setIsExpanded((p) => !p) : undefined}
      >
        <span className="shrink-0">{getToolDisplayLabel(item.name)}</span>
        {detailText && (
          isBash ? (
            <span className="font-normal opacity-70 flex-1 min-w-0 font-mono whitespace-pre-wrap break-all">
              : {detailText}
            </span>
          ) : (
            <FadeClip className="font-normal opacity-70 flex-1 min-w-0">
              : {detailText}
            </FadeClip>
          )
        )}
        {needsExpand && (
          <img
            src={chevronIcon}
            alt=""
            className={`w-3 h-3 opacity-60 shrink-0 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
          />
        )}
      </div>

      {isExpanded && (
        <div className="mt-1 ml-4 flex flex-col gap-0.5">
          {extraFields.map(({ key, value }) => (
            <div key={key} className="text-[11px] text-[#808080] font-family-satoshi leading-relaxed">
              <span className="font-medium opacity-60">{key}:</span>{' '}
              <span className="font-mono whitespace-pre-wrap break-all">{value}</span>
            </div>
          ))}
        </div>
      )}

      {/* Browser-automation screenshot — thumbnail opens the full-screen lightbox. */}
      {screenshotUrl && item.status === 'completed' && (
        <div
          className="mt-2 ml-4 cursor-pointer group overflow-hidden rounded-lg"
          style={{ maxWidth: '320px' }}
          onClick={() => setShowLightbox(true)}
        >
          <img
            src={screenshotUrl}
            alt="Screenshot"
            decoding="async"
            className="w-full max-h-40 object-cover object-top rounded-lg border border-light-stroke dark:border-dark-stroke transition-transform duration-200 group-hover:scale-[1.02]"
          />
        </div>
      )}

      {showLightbox && screenshotUrl && (
        <ImageLightbox src={screenshotUrl} onClose={() => setShowLightbox(false)} />
      )}
    </div>
  );
};

const ToolsSection = ({
  items,
  isStreaming,
  isLastBlock,
}: {
  items: { name: string; status: string; id: string; detail?: string; input?: Record<string, any>; screenshotImageId?: string }[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) => {
  if (items.length === 0) return null;

  const lastItem = items[items.length - 1];
  const isActivelyStreaming = isStreaming && isLastBlock && lastItem.status !== 'completed';

  return (
    <div className="flex flex-col gap-0.5">
      {items.map((item) => (
        <ToolItemRow
          key={item.id}
          item={item}
          isActivelyStreaming={isActivelyStreaming && item.id === lastItem.id}
        />
      ))}
    </div>
  );
};

const AgentSwitchSection = ({
  displayName,
  color,
  description,
  isStreaming,
  isLastBlock,
}: {
  displayName: string;
  color: string;
  description?: string;
  isStreaming: boolean;
  isLastBlock: boolean;
}) => {
  const isActive = isStreaming && isLastBlock;

  return (
    <div className="flex items-center gap-2 py-1">
      <div className="flex items-center gap-1.5">
        <div
          className={`w-2 h-2 rounded-full shrink-0 ${isActive ? 'animate-pulse' : ''}`}
          style={{ backgroundColor: color }}
        />
        <span
          className={`text-sm font-semibold font-family-satoshi ${isActive ? 'animate-text-shimmer' : ''}`}
          style={{ color }}
        >
          {displayName}
        </span>
      </div>
      {description && (
        <FadeClip className="text-xs text-[#808080] dark:text-[#808080] max-w-75">
          {description}
        </FadeClip>
      )}
    </div>
  );
};

// Full-width conversation separator marking a context compaction. While running,
// the centered label carries an accent-coloured shimmer sweep (the text itself
// stays muted); once done it settles to "Context compacted".
//
// PURE function of `status` — no local state, no timer. An earlier timer-based
// minimum-visible hold could strand the label on "Compacting context" even after
// the `done` block had arrived (the timer's flag never flipped). Deriving the
// label directly from the block status makes a stuck state impossible: the moment
// the store's compaction block is `done`, this renders "Context compacted". The
// real start→done window (~1-2s of summarize) is long enough to see the shimmer,
// so no artificial hold is needed.
const CompactionSection = ({ status }: { status: 'start' | 'done' }) => {
  const inProgress = status !== 'done';
  return (
    <div className="flex items-center gap-3 my-4 text-[#808080] dark:text-[#808080] select-none">
      <div className="flex-1 h-px bg-current opacity-15" />
      <span
        className={`text-xs font-medium font-family-satoshi whitespace-nowrap ${inProgress ? 'animate-text-shimmer-accent' : ''}`}
      >
        {inProgress ? 'Compacting context' : 'Context compacted'}
      </span>
      <div className="flex-1 h-px bg-current opacity-15" />
    </div>
  );
};

const TextSection = ({ content, mcpApps, isStreaming }: { content: string; mcpApps?: McpAppData[]; isStreaming?: boolean }) => {
  if (!content) return null;
  return (
    <div className="animate-fade-in">
      <MarkdownRenderer content={content} mcpApps={mcpApps} isStreaming={isStreaming} />
    </div>
  );
};

const InlineSteps = ({ blocks, isStreaming = false, mcpApps, webSearchApps }: InlineStepsProps) => {
  // Web-search image cards are injected once, immediately before the first text block.
  let webSearchInjected = false;

  return (
    <div className="flex flex-col">
      {blocks.map((block, index) => {
        const isLastBlock = index === blocks.length - 1;
        const prevBlock = index > 0 ? blocks[index - 1] : null;
        const isTextNonTextBoundary = prevBlock && (
          (prevBlock.type === 'text' && block.type !== 'text') ||
          (prevBlock.type !== 'text' && block.type === 'text')
        );
        const spacingClass = isTextNonTextBoundary ? 'mt-4' : prevBlock ? 'mt-1.5' : '';

        if (block.type === 'reasoning') {
          return (
            <div key={`reasoning-${index}`} className={spacingClass}>
              <ReasoningSection
                steps={block.steps}
                isStreaming={isStreaming}
                isLastBlock={isLastBlock}
              />
            </div>
          );
        }

        if (block.type === 'tools') {
          return (
            <div key={`tools-${index}`} className={spacingClass}>
              <ToolsSection
                items={block.items}
                isStreaming={isStreaming}
                isLastBlock={isLastBlock}
              />
            </div>
          );
        }

        if (block.type === 'agent_switch') {
          return (
            <div key={`agent-${index}`} className={spacingClass}>
              <AgentSwitchSection
                displayName={block.displayName}
                color={block.color}
                description={block.description}
                isStreaming={isStreaming}
                isLastBlock={isLastBlock}
              />
            </div>
          );
        }

        if (block.type === 'mcp_card') {
          return (
            <div key={`mcp-${block.toolEventId}`} className="my-3">
              <McpAppCard app={block.app} />
            </div>
          );
        }

        if (block.type === 'compaction') {
          return (
            <div key={`compaction-${index}`} className={spacingClass}>
              <CompactionSection status={block.status} />
            </div>
          );
        }

        if (block.type === 'text') {
          const shouldInjectWebSearch = !webSearchInjected && webSearchApps && webSearchApps.length > 0;
          if (shouldInjectWebSearch) webSearchInjected = true;

          // Suppress the label when the previous block is text from the SAME
          // subagent — keeps a long subagent reply from getting a label on
          // every paragraph.
          const prevTextBlock = prevBlock && prevBlock.type === 'text' ? prevBlock : null;
          const showAgentLabel = !!block.agentName &&
            (!prevTextBlock || prevTextBlock.agentName !== block.agentName);

          // Thin separator between any two adjacent text blocks — replaces
          // the visual gap left by removing per-block copy buttons. Same
          // 0.5px / 15% opacity treatment used by markdown `<hr>` in
          // MarkdownRenderer for UI consistency.
          const showSeparator = !!prevTextBlock;

          return (
            <div key={`text-${index}`} className={spacingClass}>
              {shouldInjectWebSearch && (
                <div className="my-3 flex flex-col gap-3">
                  {webSearchApps!.map((app) => (
                    <McpAppCard key={app.id} app={app} />
                  ))}
                </div>
              )}
              {showSeparator && (
                <div
                  className="my-3"
                  style={{ height: '0.5px', background: 'currentColor', opacity: 0.15 }}
                />
              )}
              {showAgentLabel && (
                <div
                  className="text-xs font-family-satoshi font-medium mb-1.5 lowercase tracking-wide"
                  style={{ color: block.agentColor }}
                >
                  {block.agentDisplayName || block.agentName}
                </div>
              )}
              <TextSection content={block.content} mcpApps={mcpApps} isStreaming={isStreaming} />
            </div>
          );
        }

        return null;
      })}
      {isStreaming && <div className="mt-3"><CruxLogoLoader /></div>}
    </div>
  );
};

export default memo(InlineSteps);
