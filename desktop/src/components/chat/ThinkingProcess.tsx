import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import type { ThinkingStep, SubEvent } from '../../types/chat';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import SourcesWhite from '../../assets/sources-white.svg';
import SourcesBlack from '../../assets/sources-black.svg';
import BrainWhite from '../../assets/brain-white.svg';
import BrainBlack from '../../assets/brain-black.svg';
import TerminalWhite from '../../assets/terminal-white.svg';
import TerminalBlack from '../../assets/terminal-black.svg';
import CodeWhite from '../../assets/code-white.svg';
import CodeBlack from '../../assets/code-black.svg';
import DoneWhite from '../../assets/done-white.svg';
import DoneBlack from '../../assets/done-black.svg';
import ErrorIconWhite from '../../assets/error-white.svg';
import ErrorIconBlack from '../../assets/error-black.svg';

interface ThinkingProcessProps {
  thinkingSteps: ThinkingStep[];
  isStreaming: boolean;
  isAgentMode?: boolean;
  onThinkingClick?: () => void;
}

const getAgentIcon = (label: string, isDark: boolean): string => {
  const normalized = label.toUpperCase();
  
  if (normalized.includes('THINKING')) return isDark ? BrainWhite : BrainBlack;
  if (normalized.includes('TERMINAL')) return isDark ? TerminalWhite : TerminalBlack;
  if (normalized.includes('SEARCH') || normalized.includes('WEB')) return isDark ? WebWhite : WebBlack;
  if (normalized.includes('WRITING') || normalized.includes('CODE')) return isDark ? CodeWhite : CodeBlack;
  if (normalized.includes('COMPLETE') || normalized.includes('DONE')) return isDark ? DoneWhite : DoneBlack;
  if (normalized.includes('ERROR')) return isDark ? ErrorIconWhite : ErrorIconBlack;
  
  return isDark ? BrainWhite : BrainBlack;
};

const TerminalBox = ({ text }: { text: string }) => (
  <div className="
    bg-[#F2F2F2] dark:bg-dark-circle-bg
    rounded-md px-3 py-2
    font-mono text-sm
    text-[#A300A3] dark:text-[#00FFFF]
    inline-block font-semibold
  ">
    {text}
  </div>
);

const ErrorBox = ({ text }: { text: string }) => (
  <div className="
    bg-light-input dark:bg-dark-input
    rounded-md px-3 py-2
    text-sm
    text-[#FF2C2C]
    inline-block
  ">
    {text}
  </div>
);

const NormalText = ({ text, isDark }: { text: string; isDark: boolean }) => (
  <span className={`text-sm font-family-satoshi ${isDark ? 'text-[#808080]' : 'text-[#808080]'}`}>
    {text}
  </span>
);

const ThinkingProcess = ({ thinkingSteps, isStreaming, isAgentMode = false, onThinkingClick }: ThinkingProcessProps) => {
  const { theme } = useTheme();
  const { openThoughts } = useEnvironment();
  const isDark = theme === 'dark';

  const webIcon = isDark ? WebWhite : WebBlack;
  const sourcesIcon = isDark ? SourcesWhite : SourcesBlack;

  // Cutout border color for favicon overlap
  const ringColor = isDark ? 'border-dark-bg' : 'border-light-bg';

  // Get favicon from URL
  const getFavicon = (url: string) => `https://www.google.com/s2/favicons?domain_url=${url}&sz=32`;

  // No steps yet
  if (thinkingSteps.length === 0) return null;

  const isThinkingComplete = !isStreaming && thinkingSteps.length > 0;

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

  // Get current step
  const currentStep = thinkingSteps[thinkingSteps.length - 1];
  
  // Check if this is cowork mode from step data
  const isCoworkMode = currentStep?.isCoworkMode === true;

  // AGENT MODE or COWORK MODE: Show only the latest step with brain icon
  if (isAgentMode || isCoworkMode) {
    
    return (
      <div className="flex flex-col w-full mb-6 animate-pulse">
        {/* Header */}
        <div className={`text-base font-bold mb-3 font-family-satoshi ${isDark ? 'text-white' : 'text-black'}`}>
          Thinking
        </div>

        {/* Current Step Container - New Agent Design */}
        <div className="flex gap-3 items-start pl-4">
          
          {/* Icon */}
          <img
            src={getAgentIcon(currentStep.title, isDark)}
            alt={currentStep.title}
            className="w-5 h-5 opacity-80 shrink-0 mt-2"
          />

          {/* Sub Events - Text with special formatting */}
          <div className="flex flex-col gap-2 flex-1">
            {currentStep.subEvents.map((subEvent, index) => (
              <div key={index}>
                {subEvent.type === 'status' || subEvent.type === 'log' ? (
                  <>
                    {currentStep.title.toUpperCase().includes('TERMINAL') ? (
                      <TerminalBox text={subEvent.text || ''} />
                    ) : currentStep.title.toUpperCase().includes('ERROR') ? (
                      <ErrorBox text={subEvent.text || ''} />
                    ) : (
                      <NormalText text={subEvent.text || ''} isDark={isDark} />
                    )}
                  </>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full mb-6 animate-pulse">
      {/* Header */}
      <div className={`text-base font-bold mb-3 font-family-satoshi ${isDark ? 'text-white' : 'text-black'}`}>
        Thinking
      </div>

      {/* Current Step Container */}
      <div className="flex flex-col gap-2 pl-4">
        
        {/* Step Title */}
        <div className="flex items-center gap-3">
          <img
            src={webIcon}
            alt="task"
            className="w-4 h-4 opacity-70"
          />
          <span className={`text-sm font-medium font-family-satoshi ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
            {currentStep.title}
          </span>
        </div>

        {/* Sub Events - Dimmed */}
        {currentStep.subEvents.length > 0 && (
          <div className="flex flex-col gap-2 pl-7">
            {currentStep.subEvents.map((subEvent, index) => (
              <SubEventItem
                key={index}
                subEvent={subEvent}
                isDark={isDark}
                sourcesIcon={sourcesIcon}
                ringColor={ringColor}
                getFavicon={getFavicon}
                maxSources={3}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface SubEventItemProps {
  subEvent: SubEvent;
  isDark: boolean;
  sourcesIcon: string;
  ringColor: string;
  getFavicon: (url: string) => string;
  maxSources?: number;
}

const SubEventItem = ({ subEvent, isDark, sourcesIcon, ringColor, getFavicon, maxSources = 3 }: SubEventItemProps) => {
  // Status or Log text
  if (subEvent.type === 'status' || subEvent.type === 'log') {
    return (
      <div className="flex items-center gap-2">
        <span className={`text-xs font-family-satoshi ${isDark ? 'text-[#808080]' : 'text-[#808080]'}`}>
          {subEvent.text}
        </span>
      </div>
    );
  }

  // Sources
  if (subEvent.type === 'sources') {
    // Get unique sources by domain
    const getUniqueSources = () => {
      if (!subEvent.sources) return [];
      
      const seenDomains = new Set<string>();
      const unique: typeof subEvent.sources = [];
      
      for (const source of subEvent.sources) {
        try {
          const domain = new URL(source.url).hostname.replace('www.', '');
          if (!seenDomains.has(domain)) {
            seenDomains.add(domain);
            unique.push(source);
          }
        } catch {
          unique.push(source);
        }
      }
      
      return unique;
    };

    const uniqueSources = getUniqueSources();
    const displaySources = uniqueSources.slice(0, maxSources);

    return (
      <div className="flex items-center gap-2 flex-wrap">
        <img
          src={sourcesIcon}
          alt="sources"
          className="w-3.5 h-3.5 opacity-60"
        />
        
        {subEvent.query && (
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-[#808080]' : 'text-[#808080]'}`}>
            {subEvent.query}
          </span>
        )}

        {displaySources.length > 0 && (
          <div className="flex items-center -space-x-2 ml-1">
            {displaySources.map((source, i) => (
              <img
                key={i}
                src={getFavicon(source.url)}
                alt={source.title}
                className={`
                  w-4 h-4 rounded-full object-cover bg-white ${ringColor}
                `}
              />
            ))}
            {(
              <span className={`
                text-xs font-family-satoshi ml-1 px-2 py-0.5 rounded-full
                ${isDark ? 'bg-dark-circle-bg text-gray-300' : 'bg-[#E6FADE] text-gray-600'}
              `}>
                +more
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  return null;
};

export default ThinkingProcess;