import { useEnvironment } from '../../context/EnvironmentContext';
import { useTheme } from '../../context/ThemeContext';
import type { ThinkingStep } from '../../types/chat';
import CrossWhite from '../../assets/plus-white.svg';
import CrossBlack from '../../assets/plus-black.svg';
import BrainWhite from '../../assets/brain-white.svg';
import BrainBlack from '../../assets/brain-black.svg';

const ThoughtSidebar = () => {
  const { thoughtLogs, closeSidePanel } = useEnvironment();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const closeIcon = isDark ? CrossWhite : CrossBlack;
  const brainIcon = isDark ? BrainWhite : BrainBlack;

  const steps = thoughtLogs as ThinkingStep[] | null;

  if (!steps || steps.length === 0) return null;

  const lineColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  const dotColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';

  return (
    <div className="w-full h-full flex flex-col bg-light-bg dark:bg-dark-bg border-l border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20">

      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-light-sidebar-stroke/10 dark:border-dark-sidebar-stroke/10">
        <h2 className="text-lg font-family-satoshi font-medium">Thought process</h2>
        <button
          onClick={closeSidePanel}
          className="p-1 hover:opacity-60 transition-opacity cursor-pointer"
        >
          <img src={closeIcon} alt="Close" className="w-5 h-5 transform rotate-45" />
        </button>
      </div>

      {/* Content - Full Timeline */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
        <div className="flex flex-col">
          {steps.map((step, stepIndex) => {
            const isLast = stepIndex === steps.length - 1;

            return (
              <div key={step.id} className="relative flex gap-4 pb-6 last:pb-0">

                {/* TIMELINE COLUMN */}
                <div className="relative flex flex-col items-center min-w-6">
                  <div className={`absolute top-1 w-2.5 h-2.5 rounded-full z-10 ${dotColor}`} />
                  {!isLast && (
                    <div className={`absolute top-4 -bottom-4 w-px ${lineColor}`} />
                  )}
                </div>

                {/* CONTENT COLUMN */}
                <div className="flex flex-col gap-2 w-full -mt-0.5">
                  <div className="flex gap-3 items-start">
                    <img
                      src={brainIcon}
                      alt="Thinking"
                      className="w-5 h-5 opacity-80 shrink-0 mt-2"
                    />

                    <div className="flex flex-col gap-2 flex-1">
                      {step.subEvents.map((subEvent, subIndex) => (
                        <div key={subIndex}>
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
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default ThoughtSidebar;