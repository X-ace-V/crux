import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import type { ThinkingStep, ActiveToolCall } from '../../types/chat';

interface ThinkingProcessProps {
  thinkingSteps: ThinkingStep[];
  isStreaming: boolean;
  onThinkingClick?: () => void;
  activeToolCalls?: ActiveToolCall[];
}

const ThinkingProcess = ({ thinkingSteps, isStreaming, onThinkingClick, activeToolCalls }: ThinkingProcessProps) => {
  const { theme } = useTheme();
  const { openThoughts } = useEnvironment();
  const isDark = theme === 'dark';

  if (thinkingSteps.length === 0 && (!activeToolCalls || activeToolCalls.length === 0)) return null;

  const isComplete = !isStreaming;
  const hasTools = activeToolCalls && activeToolCalls.length > 0;

  // --- Completed state: clickable "Thinking" text ---
  if (isComplete) {
    return (
      <div className="flex w-full mb-6">
        <button
          onClick={() => {
            if (onThinkingClick) {
              onThinkingClick();
            } else {
              openThoughts(thinkingSteps);
            }
          }}
          className={`
            text-base font-medium font-family-satoshi cursor-pointer hover:opacity-70 transition-opacity
            bg-clip-text text-transparent
            bg-linear-to-r from-[#000000] to-[#555555]
            dark:from-[#ffffff] dark:to-[#808080]
          `}
        >
          Thinking
        </button>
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
