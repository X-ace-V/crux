import { memo } from 'react';
import type { ThinkingStep, ActiveToolCall } from '../../types/chat';
import { getToolDisplayLabel } from '../workspace/tools/getToolDisplayLabel';

interface ThinkingProcessProps {
  thinkingSteps: ThinkingStep[];
  isStreaming: boolean;
  activeToolCalls?: ActiveToolCall[];
}

const ThinkingProcess = ({ thinkingSteps, isStreaming, activeToolCalls }: ThinkingProcessProps) => {
  if (thinkingSteps.length === 0 && (!activeToolCalls || activeToolCalls.length === 0)) return null;

  const isComplete = !isStreaming;
  const hasTools = activeToolCalls && activeToolCalls.length > 0;

  // Legacy messages collapse completed reasoning into a single label.
  if (isComplete) {
    const headerTitle = thinkingSteps[thinkingSteps.length - 1]?.title;
    const label = headerTitle && headerTitle !== 'Thinking' ? headerTitle : 'Thinking';
    return (
      <div className="flex w-full mb-6">
        <span className="text-sm font-medium font-family-satoshi text-[#808080] dark:text-[#999999]">
          {label}
        </span>
      </div>
    );
  }

  // Active tool calls take precedence over reasoning text while streaming.
  if (hasTools) {
    const latestTool = activeToolCalls[activeToolCalls.length - 1];
    const toolText = getToolDisplayLabel(latestTool.name);

    return (
      <div className="flex items-center gap-1.5 w-full mb-6">
        <span className="text-sm font-medium font-family-satoshi animate-text-shimmer">
          {toolText}
        </span>
      </div>
    );
  }

  const currentStep = thinkingSteps[thinkingSteps.length - 1];
  const headerTitle = currentStep?.title && currentStep.title !== 'Thinking'
    ? currentStep.title
    : null;
  const thinkingText = headerTitle ? `Thinking : ${headerTitle}` : 'Thinking';

  return (
    <div className="flex items-center gap-1.5 w-full mb-6">
      <span className="text-sm font-medium font-family-satoshi animate-text-shimmer">
        {thinkingText}
      </span>
    </div>
  );
};

export default memo(ThinkingProcess);
