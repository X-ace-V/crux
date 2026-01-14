import { useState } from 'react';
import type { Citation } from './CitationParser';
import { getFaviconUrl } from './CitationParser';
import { useTheme } from '../../../context/ThemeContext';
import { useEnvironment } from '../../../context/EnvironmentContext';

interface CitationBubblesProps {
  citations: Citation[];
  maxDisplay?: number;
}

const CitationBubbles = ({ citations, maxDisplay = 3 }: CitationBubblesProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const { theme } = useTheme();
  const { openCitations } = useEnvironment();
  const isDark = theme === 'dark';

  if (citations.length === 0) return null;

  // Limit to maxDisplay icons
  const displayCitations = citations.slice(0, maxDisplay);

  // Pill background color on hover
  const pillBg = isDark ? 'bg-[#3B3B3B]' : 'bg-[#E5E5E5]';
  
  // Ring color to create cutout effect
  const ringColor = isDark ? 'border-dark-bg' : 'border-light-bg';
  
  // When hovered, ring should match pill background
  const hoverRingColor = isDark ? 'border-[#3B3B3B]' : 'border-[#E5E5E5]';

  return (
    <span
      className={`
        inline-flex items-center relative ml-1.5 cursor-pointer
        rounded-full transition-colors duration-200
        px-1.5 py-0.5
        ${isHovered ? pillBg : 'bg-transparent'}
      `}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={() => openCitations(citations)}
    >
      <span className="flex items-center -space-x-1.5">
        {displayCitations.map((citation, index) => (
          <span
            key={citation.index}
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
      </span>
    </span>
  );
};

export default CitationBubbles;