import type { ThinkingStep, ActiveToolCall } from '../../types/chat';

interface ThinkingProcessProps {
  thinkingSteps: ThinkingStep[];
  isStreaming: boolean;
  activeToolCalls?: ActiveToolCall[];
}

const ThinkingProcess = ({ thinkingSteps, isStreaming, activeToolCalls }: ThinkingProcessProps) => {
  if (thinkingSteps.length === 0 && (!activeToolCalls || activeToolCalls.length === 0)) return null;

  const isComplete = !isStreaming;
  const hasTools = activeToolCalls && activeToolCalls.length > 0;

  // --- Completed state: show "Thinking" label (legacy, no sidebar) ---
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

  // --- Streaming state ---

  // When tools are active, show "Using tool : tool_name" with shimmer
  if (hasTools) {
    const latestTool = activeToolCalls[activeToolCalls.length - 1];
    const toolText = `Using tool : ${latestTool.name}`;

    return (
      <div className="flex items-center gap-1.5 w-full mb-6">
        <span className="text-sm font-medium font-family-satoshi animate-text-shimmer">
          {toolText}
        </span>
      </div>
    );
  }

  // Reasoning active — show "Thinking : header_title" with shimmer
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

export default ThinkingProcess;
