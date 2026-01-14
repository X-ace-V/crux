import { useEnvironment } from '../../../context/EnvironmentContext';
import { useTheme } from '../../../context/ThemeContext';
import { getFaviconUrl } from './CitationParser';

// Icons
import CrossWhite from '../../../assets/plus-white.svg';
import CrossBlack from '../../../assets/plus-black.svg';

const CitationsSidebar = () => {
  const { citationLogs, closeSidePanel } = useEnvironment();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const closeIcon = isDark ? CrossWhite : CrossBlack;

  if (!citationLogs || citationLogs.length === 0) return null;

  // Card styling
  const cardBg = isDark ? 'bg-[#2A2A2A]' : 'bg-[#F5F5F5]';
  const cardHover = isDark ? 'hover:bg-[#333333]' : 'hover:bg-[#EBEBEB]';
  const textPrimary = isDark ? 'text-white' : 'text-[#1A1A1A]';
  const textSecondary = isDark ? 'text-gray-400' : 'text-gray-500';

  return (
    <div className="w-full h-full flex flex-col bg-light-bg dark:bg-dark-bg">

      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-light-sidebar-stroke/10 dark:border-dark-sidebar-stroke/10">
        <h2 className="text-lg font-family-satoshi font-medium">Citations</h2>
        <button
          onClick={closeSidePanel}
          className="p-1 hover:opacity-60 transition-opacity cursor-pointer"
        >
          <img src={closeIcon} alt="Close" className="w-5 h-5 transform rotate-45" />
        </button>
      </div>

      {/* Citations List */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-4">
        <div className="flex flex-col gap-3">
          {citationLogs.map((citation, index) => (
            
            <a
              key={`${citation.index}-${index}`}
              href={citation.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`
                block rounded-xl p-4 transition-colors duration-200
                ${cardBg} ${cardHover}
              `}
            >
              {/* Source Header */}
              <div className="flex items-center gap-2 mb-2">
                <img
                  src={getFaviconUrl(citation.url)}
                  alt={citation.title}
                  className="w-4 h-4 rounded-full bg-white"
                />
                <span className={`text-sm ${textSecondary}`}>
                  {citation.title}
                </span>
              </div>

              {/* Citation Title/URL */}
              <h3 className={`text-base font-medium ${textPrimary} line-clamp-2`}>
                {formatUrlTitle(citation.url)}
              </h3>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
};

/**
 * Extract a readable title from URL path
 */
const formatUrlTitle = (url: string): string => {
  try {
    const urlObj = new URL(url);
    const path = urlObj.pathname;
    
    // Get last meaningful segment
    const segments = path.split('/').filter(s => s.length > 0);
    if (segments.length === 0) return urlObj.hostname;
    
    const lastSegment = segments[segments.length - 1];
    
    // Clean up the segment (replace dashes/underscores with spaces, decode URI)
    return decodeURIComponent(lastSegment)
      .replace(/[-_]/g, ' ')
      .replace(/\.\w+$/, '') // Remove file extension
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  } catch {
    return url;
  }
};

export default CitationsSidebar;