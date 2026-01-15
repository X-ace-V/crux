import { useEnvironment } from '../../context/EnvironmentContext';
import { useTheme } from '../../context/ThemeContext';
import type { ThinkingStep, SubEvent } from '../../types/chat';

// Icons
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import SourcesWhite from '../../assets/sources-white.svg';
import SourcesBlack from '../../assets/sources-black.svg';
import CrossWhite from '../../assets/plus-white.svg';
import CrossBlack from '../../assets/plus-black.svg';

const ThoughtSidebar = () => {
  const { thoughtLogs, closeSidePanel } = useEnvironment();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const webIcon = isDark ? WebWhite : WebBlack;
  const sourcesIcon = isDark ? SourcesWhite : SourcesBlack;
  const closeIcon = isDark ? CrossWhite : CrossBlack;

  // Cast to ThinkingStep[] (will need context update)
  const steps = thoughtLogs as ThinkingStep[] | null;

  if (!steps || steps.length === 0) return null;

  const getFavicon = (url: string) => `https://www.google.com/s2/favicons?domain_url=${url}&sz=32`;

  // Timeline colors
  const lineColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  const dotColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  const ringColor = isDark ? 'border-dark-bg' : 'border-light-bg';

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

                  {/* Step Title */}
                  <div className="flex items-center gap-3">
                    <img
                      src={webIcon}
                      alt="task"
                      className="w-4 h-4 opacity-80"
                    />
                    <span className={`text-sm font-medium font-family-satoshi ${isDark ? 'text-gray-100' : 'text-gray-800'}`}>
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
        <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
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
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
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
                  className={`w-5 h-5 rounded-full object-cover bg-gray-200 dark:bg-gray-600 border-[1.5px] ${ringColor}`}
                />
              </a>
            ))}
            {(
              <span className={`
                text-xs font-family-satoshi ml-1 px-2 py-0.5 rounded-full
                ${isDark ? 'bg-[#3B3B3B] text-gray-300' : 'bg-[#E5E5E5] text-gray-600'}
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