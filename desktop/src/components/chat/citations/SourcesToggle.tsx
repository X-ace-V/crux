import { useState } from 'react';
import type { Citation } from './CitationParser';
import { getFaviconUrl } from './CitationParser';
import { useTheme } from '../../../context/ThemeContext';
import { useEnvironment } from '../../../context/EnvironmentContext';

interface SourcesToggleProps {
  citations: Citation[];
  maxDisplay?: number;
}

const SourcesToggle = ({ citations, maxDisplay = 3 }: SourcesToggleProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const { theme } = useTheme();
  const { openCitations } = useEnvironment();
  const isDark = theme === 'dark';

  if (citations.length === 0) return null;

  // Get unique citations by URL to avoid duplicates
  const uniqueCitations = citations.filter(
    (citation, index, self) =>
      index === self.findIndex((c) => c.url === citation.url)
  );

  const displayCitations = uniqueCitations.slice(0, maxDisplay);

  // Pill background color on hover
  const pillBg = isDark ? 'bg-[#3B3B3B]' : 'bg-[#E5E5E5]';

  // Ring colors
  const ringColor = isDark ? 'border-dark-bg' : 'border-light-bg';
  const hoverRingColor = isDark ? 'border-[#3B3B3B]' : 'border-[#E5E5E5]';

  return (
    <div
      className={`
        inline-flex items-center cursor-pointer
        rounded-full transition-colors duration-200
        px-1.5 py-1
        ${isHovered ? pillBg : 'bg-transparent'}
      `}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={() => openCitations(uniqueCitations)}
    >
      <div className="flex items-center -space-x-2">
        {displayCitations.map((citation, index) => (
          <span
            key={`${citation.index}-${citation.url}`}
            title={citation.title}
            className={`
              relative block w-5 h-5 rounded-full overflow-hidden
              border-2 transition-colors duration-200
              bg-white
              ${isHovered ? hoverRingColor : ringColor}
            `}
            style={{ zIndex: displayCitations.length - index }}
          >
            <img
              src={getFaviconUrl(citation.url)}
              alt={citation.title}
              className="w-full h-full object-cover"
            />
          </span>
        ))}
      </div>
    </div>
  );
};

export default SourcesToggle;