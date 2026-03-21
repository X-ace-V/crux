import { useState } from 'react';
import type { InlineBlock, ThinkingStep, McpAppData } from '../../types/chat';
import { useEnvironment } from '../../context/EnvironmentContext';
import { useTheme } from '../../context/ThemeContext';
import MarkdownRenderer from './MarkdownRenderer';
import McpAppCard from './McpAppCard';
import CruxLogoLoader from './CruxLogoLoader';
import ChevronDown from '../../assets/chevron-down.svg';
import ChevronDownWhite from '../../assets/chevron-down-white.svg';

interface InlineStepsProps {
  blocks: InlineBlock[];
  isStreaming?: boolean;
  mcpApps?: McpAppData[];
  webSearchApps?: McpAppData[];
}

// --- Reasoning Section ---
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
  const chevronIcon = theme === 'dark' ? ChevronDownWhite : ChevronDown;

  if (steps.length === 0) return null;

  const latestStep = steps[steps.length - 1];
  const headerTitle = latestStep?.title && latestStep.title !== 'Thinking'
    ? latestStep.title
    : 'Thinking';

  // Actively streaming reasoning = last block + streaming + no text after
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

// --- Tools Section ---
const ToolsSection = ({
  items,
  isStreaming,
  isLastBlock,
}: {
  items: { name: string; status: string; id: string; detail?: string }[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) => {
  const { openEnvironment } = useEnvironment();
  if (items.length === 0) return null;

  const lastItem = items[items.length - 1];
  const isActivelyStreaming = isStreaming && isLastBlock && lastItem.status !== 'completed';

  return (
    <div className="flex flex-col gap-0.5">
      {items.map((item) => (
        <button
          key={item.id}
          onClick={() => openEnvironment()}
          className={`
            text-sm font-medium font-family-satoshi text-left cursor-pointer
            hover:opacity-70 transition-opacity
            text-[#808080] dark:text-[#808080]
            ${isActivelyStreaming && item.id === lastItem.id ? 'animate-text-shimmer' : ''}
          `}
        >
          Tool {item.name}
          {item.detail && (
            <span className="ml-1 font-normal opacity-70">
              : {item.detail.length > 60 ? item.detail.slice(0, 60) + '...' : item.detail}
            </span>
          )}
        </button>
      ))}
    </div>
  );
};

// --- Agent Switch Section ---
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
        <span className="text-xs text-[#808080] dark:text-[#808080] truncate max-w-[300px]">
          {description.length > 80 ? description.slice(0, 80) + '...' : description}
        </span>
      )}
    </div>
  );
};

// --- Text Section ---
const TextSection = ({ content, mcpApps }: { content: string; mcpApps?: McpAppData[] }) => {
  if (!content) return null;
  return (
    <div className="animate-fade-in">
      <MarkdownRenderer content={content} mcpApps={mcpApps} />
    </div>
  );
};

// --- Main Component ---
const InlineSteps = ({ blocks, isStreaming = false, mcpApps, webSearchApps }: InlineStepsProps) => {
  // Track whether we've injected web search cards (inject before first text block)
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

        if (block.type === 'text') {
          // Inject web search image cards BEFORE the first text block
          const shouldInjectWebSearch = !webSearchInjected && webSearchApps && webSearchApps.length > 0;
          if (shouldInjectWebSearch) webSearchInjected = true;

          return (
            <div key={`text-${index}`} className={spacingClass}>
              {shouldInjectWebSearch && (
                <div className="my-3 flex flex-col gap-3">
                  {webSearchApps!.map((app) => (
                    <McpAppCard key={app.id} app={app} />
                  ))}
                </div>
              )}
              <TextSection content={block.content} mcpApps={mcpApps} />
            </div>
          );
        }

        return null;
      })}
      {isStreaming && <div className="mt-3"><CruxLogoLoader /></div>}
    </div>
  );
};

export default InlineSteps;
