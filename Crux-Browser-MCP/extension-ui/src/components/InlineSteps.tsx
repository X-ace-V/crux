import { useState } from 'react';
import type { InlineBlock, ToolItem, ThinkingStep } from '../types/chat';
import { useTheme } from '../context/ThemeContext';
import MarkdownRenderer from './MarkdownRenderer';

interface Props {
  blocks: InlineBlock[];
  isStreaming?: boolean;
}

export default function InlineSteps({ blocks, isStreaming }: Props) {
  return (
    <div className="space-y-2">
      {blocks.map((block, i) => {
        const isLast = i === blocks.length - 1;

        switch (block.type) {
          case 'reasoning':
            return (
              <ReasoningSection
                key={`r-${i}`}
                steps={block.steps}
                isStreaming={!!isStreaming}
                isLastBlock={isLast}
              />
            );
          case 'tools':
            return (
              <ToolsSection
                key={`t-${i}`}
                items={block.items}
                isStreaming={!!isStreaming}
                isLastBlock={isLast}
              />
            );
          case 'text':
            return (
              <TextSection
                key={`x-${i}`}
                content={block.content}
                isStreaming={!!isStreaming}
                isLastBlock={isLast}
              />
            );
          default:
            return null;
        }
      })}

      {/* Streaming indicator when no blocks yet */}
      {isStreaming && blocks.length === 0 && (
        <div className="flex items-center gap-1.5 mb-2">
          <span className="text-sm font-medium font-satoshi animate-text-shimmer">
            Thinking
          </span>
        </div>
      )}
    </div>
  );
}

// ── Reasoning: shows latest step title + chevron, expands to show all steps ──
function ReasoningSection({
  steps,
  isStreaming,
  isLastBlock,
}: {
  steps: ThinkingStep[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { theme } = useTheme();
  const chevronIcon = theme === 'dark' ? '/assets/chevron-down-white.svg' : '/assets/chevron-down.svg';
  const isActivelyStreaming = isStreaming && isLastBlock;

  if (steps.length === 0) return null;

  // Show the latest step's title as the header label
  const latestStep = steps[steps.length - 1];
  const headerTitle = latestStep.title !== 'Thinking' ? latestStep.title : 'Thinking';

  return (
    <div className="mb-1">
      <button
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`
          flex items-center gap-1.5 text-sm font-medium font-satoshi cursor-pointer
          hover:opacity-70 transition-opacity
          text-[#808080]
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
                <span className="text-xs font-medium text-[#808080]">
                  {step.title}
                </span>
              )}
              {step.subEvents.map((sub, i) => (
                <span key={i} className="text-xs text-[#808080] leading-relaxed">
                  {sub.text || ''}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Tools: "Tool tool_name" with shimmer on active ──
function ToolsSection({
  items,
  isStreaming,
  isLastBlock,
}: {
  items: ToolItem[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) {
  if (items.length === 0) return null;

  const lastItem = items[items.length - 1];
  const isActivelyStreaming = isStreaming && isLastBlock && lastItem.status !== 'completed';

  return (
    <div className="flex flex-col gap-0.5 mb-1">
      {items.map((item) => (
        <span
          key={item.id}
          className={`
            text-sm font-medium font-satoshi
            text-[#808080]
            ${isActivelyStreaming && item.id === lastItem.id ? 'animate-text-shimmer' : ''}
          `}
        >
          Tool {item.title || item.tool}
        </span>
      ))}
    </div>
  );
}

// ── Text: markdown rendered content ──
function TextSection({
  content,
  isStreaming,
  isLastBlock,
}: {
  content: string;
  isStreaming: boolean;
  isLastBlock: boolean;
}) {
  if (!content) return null;
  const isActive = isStreaming && isLastBlock;

  return (
    <div className="text-sm font-satoshi leading-relaxed">
      <MarkdownRenderer content={content} />
      {isActive && (
        <span className="inline-block w-1.5 h-4 ml-0.5 bg-accent animate-pulse align-text-bottom" />
      )}
    </div>
  );
}
