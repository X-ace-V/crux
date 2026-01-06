import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import type { SearchLog } from '../../types/chat';

// Icons
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import SourcesWhite from '../../assets/sources-white.svg'; 
import SourcesBlack from '../../assets/sources-black.svg';

interface ThinkingProcessProps {
  logs: SearchLog[];
  isStreaming: boolean;
}

const ThinkingProcess = ({ logs, isStreaming }: ThinkingProcessProps) => {
  const { theme } = useTheme();
  const { openThoughts } = useEnvironment();
  const isDark = theme === 'dark';

  const webIcon = isDark ? WebWhite : WebBlack;
  const sourcesIcon = isDark ? SourcesWhite : SourcesBlack;
  
  // Cutout border color
  const ringColor = isDark ? 'border-dark-bg' : 'border-light-bg';

  const isThinkingComplete = !isStreaming && logs.length > 0;

  // --- LIVE STREAMING VIEW ---
  if (!isThinkingComplete) {
    if (logs.length === 0) return null;

    const currentLog = logs[logs.length - 1];
    const isSearching = currentLog.step === 'searching';
    const getFavicon = (url: string) => `https://www.google.com/s2/favicons?domain_url=${url}&sz=32`;

    return (
      <div className="flex flex-col w-full mb-6 animate-fade-in">
         <div className={`text-base font-bold mb-4 font-family-satoshi ${isDark ? 'text-white' : 'text-black'}`}>
            Thinking
         </div>
         
         <div className="flex items-center gap-3 pl-4 animate-pulse">
            <img 
              src={isSearching ? webIcon : sourcesIcon} 
              alt="icon" 
              className="w-[16px] h-[16px] opacity-70" 
            />
            
            <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>
              {isSearching ? `Searching web :  ${currentLog.content}` : `Sources :`}
            </span>

             {!isSearching && currentLog.sources && (
                // ADDED OVERLAP STYLING HERE
                <div className="flex items-center -space-x-2 ml-2">
                    {currentLog.sources.map((source, i) => (
                        <img 
                            key={i} 
                            src={getFavicon(source.url)} 
                            alt="source" 
                            className={`
                                w-5 h-5 rounded-full object-cover
                                border-[1.5px] ${ringColor}
                            `} 
                        />
                    ))}
                </div>
             )}
         </div>
      </div>
    );
  }

  // --- DONE VIEW ---
  return (
    <div className="flex w-full mb-6">
      <button 
        onClick={() => openThoughts(logs)}
        className={`
            text-base font-bold font-family-satoshi cursor-pointer hover:opacity-70 transition-opacity
            bg-clip-text text-transparent
            bg-gradient-to-r from-[#000000] to-[#555555]
            dark:from-[#ffffff] dark:to-[#808080]
        `}
      >
        Thinking
      </button>
    </div>
  );
};

export default ThinkingProcess;