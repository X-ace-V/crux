import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import type { ThinkingStep } from '../../types/chat';
import BrainWhite from '../../assets/brain-white.svg';
import BrainBlack from '../../assets/brain-black.svg';

interface ThinkingProcessProps {
  thinkingSteps: ThinkingStep[];
  isStreaming: boolean;
  onThinkingClick?: () => void;
}

const ThinkingProcess = ({ thinkingSteps, isStreaming, onThinkingClick }: ThinkingProcessProps) => {
  const { theme } = useTheme();
  const { openThoughts } = useEnvironment();
  const isDark = theme === 'dark';

  const brainIcon = isDark ? BrainWhite : BrainBlack;

  if (thinkingSteps.length === 0) return null;

  const isThinkingComplete = !isStreaming && thinkingSteps.length > 0;

  // Completed state: clickable "Thinking" text
  if (isThinkingComplete) {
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

  // Streaming state: show brain icon + latest step text
  const currentStep = thinkingSteps[thinkingSteps.length - 1];

  return (
    <div className="flex flex-col w-full mb-6 animate-pulse">
      <div className={`text-base font-bold mb-3 font-family-satoshi ${isDark ? 'text-white' : 'text-black'}`}>
        Thinking
      </div>

      <div className="flex gap-3 items-start pl-4">
        <img
          src={brainIcon}
          alt="Thinking"
          className="w-5 h-5 opacity-80 shrink-0 mt-2"
        />

        <div className="flex flex-col gap-2 flex-1">
          {currentStep.subEvents.map((subEvent, index) => (
            <div key={index}>
              {(subEvent.type === 'status' || subEvent.type === 'log') && (
                <span className="text-sm font-family-satoshi text-[#808080]">
                  {subEvent.text || ''}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ThinkingProcess;
