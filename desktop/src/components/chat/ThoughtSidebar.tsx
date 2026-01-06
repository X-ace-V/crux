import { useEnvironment } from '../../context/EnvironmentContext';
import { useTheme } from '../../context/ThemeContext';
// Icons
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import SourcesWhite from '../../assets/code-white.svg'; 
import SourcesBlack from '../../assets/code-black.svg';
import CrossWhite from '../../assets/plus-white.svg'; 
import CrossBlack from '../../assets/plus-black.svg';

const ThoughtSidebar = () => {
  const { thoughtLogs, closeSidePanel } = useEnvironment();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const webIcon = isDark ? WebWhite : WebBlack;
  const sourcesIcon = isDark ? SourcesWhite : SourcesBlack;
  const closeIcon = isDark ? CrossWhite : CrossBlack;

  if (!thoughtLogs) return null;

  const getFavicon = (url: string) => `https://www.google.com/s2/favicons?domain_url=${url}&sz=32`;

  const lineColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  const dotColor = isDark ? 'bg-[#3E3939]' : 'bg-[#E5E5E5]';
  
  // Border color for the overlapping icons to match the background (creating the cutout effect)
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
             <img src={closeIcon} alt="Close" className="w-[20px] h-[20px] transform rotate-45" />
        </button>
      </div>

      {/* Content Tree */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="flex flex-col">
            {thoughtLogs.map((log, index) => {
                 const isSearching = log.step === 'searching';
                 const isLast = index === thoughtLogs.length - 1;

                 return (
                    <div key={index} className="relative flex gap-4 pb-8 last:pb-0">
                        
                        {/* TIMELINE COLUMN */}
                        <div className="relative flex flex-col items-center min-w-[24px]">
                            {/* The DOT */}
                            <div className={`
                                absolute top-[2px] w-[8px] h-[8px] rounded-full z-10
                                ${dotColor}
                            `} />

                            {/* The LINE */}
                            {!isLast && (
                                <div className={`
                                    absolute top-[14px] bottom-[-32px] w-[1px]
                                    ${lineColor}
                                `} />
                            )}
                        </div>

                        {/* CONTENT COLUMN */}
                        <div className="flex flex-col items-start gap-2 w-full">
                             
                             {/* Row: Icon + Title + (Inline Sources) */}
                             <div className="flex items-center flex-wrap -mt-1 min-h-[24px]">
                                
                                {/* Step Icon */}
                                <img 
                                    src={isSearching ? webIcon : sourcesIcon} 
                                    alt="icon" 
                                    className="w-[18px] h-[18px] opacity-80 mr-3" 
                                />
                                
                                {/* Step Text */}
                                <span className={`text-base font-family-satoshi mr-3 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
                                    {isSearching ? `Searching web :  ${log.content}` : `Sources :`}
                                </span>

                                {/* INLINE SOURCES STACK */}
                                {!isSearching && log.sources && (
                                    <div className="flex items-center -space-x-2">
                                        {log.sources.map((source, i) => (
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
                                                    className={`
                                                        w-5 h-5 rounded-full object-cover
                                                        border-2 ${ringColor}
                                                    `} 
                                                />
                                            </a>
                                        ))}
                                    </div>
                                )}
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