import { useEnvironment } from '../../context/EnvironmentContext';
import { useTheme } from '../../context/ThemeContext';
import type { ThinkingStep, SubEvent } from '../../types/chat';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import SourcesWhite from '../../assets/sources-white.svg';
import SourcesBlack from '../../assets/sources-black.svg';
import CrossWhite from '../../assets/plus-white.svg';
import CrossBlack from '../../assets/plus-black.svg';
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
    bg-[#F2F2F2] dark:bg-dark-circle-bg
    rounded-md px-3 py-2
    text-sm
    text-[#FF2C2C] font-semibold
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

const ThoughtSidebar = () => {
  const { thoughtLogs, closeSidePanel } = useEnvironment();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const webIcon = isDark ? WebWhite : WebBlack;
  const sourcesIcon = isDark ? SourcesWhite : SourcesBlack;
  const closeIcon = isDark ? CrossWhite : CrossBlack;

  const steps = thoughtLogs as ThinkingStep[] | null;

  if (!steps || steps.length === 0) return null;

  const getFavicon = (url: string) => `https://www.google.com/s2/favicons?domain_url=${url}&sz=32`;
  const lineColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  const dotColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  const ringColor = isDark ? 'border-dark-bg' : 'border-light-bg';

  // Check if this is agent mode (check if any step has agent-specific labels)
  const isAgentMode = steps.some(step => 
    ['THINKING', 'TERMINAL', 'WRITING', 'COMPLETE', 'ERROR'].some(label => 
      step.title.toUpperCase().includes(label)
    )
  );

  // Check if this is cowork mode from step data
  const isCoworkMode = steps.some(step => step.isCoworkMode === true);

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

                   {(isAgentMode || isCoworkMode) ? (
                  // AGENT MODE or COWORK MODE DESIGN
                    <>
                      {/* Icon + Text on same line */}
                      <div className="flex gap-3 items-start">
                        <img
                          src={getAgentIcon(step.title, isDark)}
                          alt={step.title}
                          className="w-5 h-5 opacity-80 shrink-0 mt-2"
                        />
                        
                        {/* Sub Events - Text with special formatting */}
                        <div className="flex flex-col gap-2 flex-1">
                          {step.subEvents.map((subEvent, subIndex) => (
                            <div key={subIndex}>
                              {subEvent.type === 'status' || subEvent.type === 'log' ? (
                                <>
                                  {step.title.toUpperCase().includes('TERMINAL') ? (
                                    <TerminalBox text={subEvent.text || ''} />
                                  ) : step.title.toUpperCase().includes('ERROR') ? (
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
                    </>
                  ) : (
                    // WEB SEARCH MODE DESIGN
                    <>
                      {/* Step Title */}
                      <div className="flex items-center gap-3">
                        <img
                          src={webIcon}
                          alt="task"
                          className="w-4 h-4 opacity-80"
                        />
                        <span className={`text-sm font-medium font-family-satoshi ${isDark ? 'text-white' : 'text-black'}`}>
                          {step.title}
                        </span>
                      </div>

                      {/* Sub Events */}
                      {step.subEvents.length > 0 && (
                        <div className="flex flex-col gap-2 pl-7 mt-1">
                          {step.subEvents.map((subEvent, subIndex) => (
                            <SubEventRow
                              key={subIndex}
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
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface SubEventRowProps {
  subEvent: SubEvent;
  isDark: boolean;
  sourcesIcon: string;
  ringColor: string;
  getFavicon: (url: string) => string;
  maxSources?: number;
}

const SubEventRow = ({ subEvent, isDark, sourcesIcon, ringColor, getFavicon, maxSources = 3 }: SubEventRowProps) => {

  // Status or Log
  if (subEvent.type === 'status' || subEvent.type === 'log') {
    return (
      <div className="flex items-center">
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
              
              <a
                key={i}
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="relative z-0 hover:z-10 hover:scale-110 transition-transform duration-200"
                title={source.title}
              >
                <img
                  src={getFavicon(source.url)}
                  alt={source.title}
                  className={`w-5 h-5 rounded-full object-cover bg-white ${ringColor}`}
                />
              </a>
            ))}
            {(
              <span className={`
                text-xs font-family-satoshi ml-1 px-2 py-0.5 rounded-full
                ${isDark ? 'bg-dark-circle-bg text-[#808080]' : 'bg-[#E6FADE] text-[#808080]'}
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

export default ThoughtSidebar;