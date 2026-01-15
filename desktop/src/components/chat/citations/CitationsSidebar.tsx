import { useEnvironment } from '../../../context/EnvironmentContext';
import { useTheme } from '../../../context/ThemeContext';
import { getFaviconUrl } from './CitationParser';

// Icons
import CrossWhite from '../../../assets/plus-white.svg';
import CrossBlack from '../../../assets/plus-black.svg';

// --- HELPER: Strip Markdown ---
const stripMarkdown = (text: string) => {
  if (!text) return '';
  return text
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1') // Remove links [text](url) -> text
    .replace(/[*_`#]/g, '')                    // Remove bold, italic, code, headers
    .trim();
};

const CitationsSidebar = () => {
  const { citationLogs, closeSidePanel } = useEnvironment();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const closeIcon = isDark ? CrossWhite : CrossBlack;

  if (!citationLogs || citationLogs.length === 0) return null;

  // Card styling
  const cardHover = isDark ? 'hover:bg-[#3B3B3B]' : 'hover:bg-[#E6FADE]';
  const textPrimary = isDark ? 'text-white' : 'text-black';
  const textSecondary = isDark ? 'text-[#E7E7E7]' : 'text-[#3D3D3D]';
  const textDescription = isDark ? 'text-[#808080]' : 'text-[#808080]';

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
                ${cardHover}
              `}
            >
              {/* Source Header: Favicon + Domain */}
              <div className="flex items-center gap-2 mb-2">
                <img
                  src={getFaviconUrl(citation.url)}
                  alt={citation.domain}
                  className="w-4 h-4 rounded-full bg-white"
                />
                <span className={`text-sm ${textSecondary}`}>
                  {citation.domain}
                </span>
              </div>

              {/* Citation Title */}
              <h3 className={`text-sm font-medium ${textPrimary} line-clamp-2 mb-1`}>
                {citation.title}
              </h3>

              {/* Citation Description */}
              {citation.description && (
                <p className={`text-xs ${textDescription} line-clamp-2`}>
                  {stripMarkdown(citation.description)}
                </p>
              )}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
};

export default CitationsSidebar;