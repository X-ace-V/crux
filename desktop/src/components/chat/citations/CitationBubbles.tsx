import { useTheme } from '../../../context/ThemeContext';
import { useEnvironment } from '../../../context/EnvironmentContext';
import { type Citation } from './CitationParser';

interface CitationBubblesProps {
  citations: Citation[];
}

const CitationBubbles = ({ citations }: CitationBubblesProps) => {
  const { theme } = useTheme();
  const { openCitations } = useEnvironment();
  const isDark = theme === 'dark';

  if (!citations || citations.length === 0) return null;

  // Select assets and colors based on theme
  const bgColor = isDark ? 'bg-[#212121]' : 'bg-[#E5E5E5]';
  const textColor = isDark ? 'text-white' : 'text-black';

  return (
    <button
      onClick={() => openCitations(citations)}
      className={`
        inline-flex items-center justify-center
        px-2 py-0.5 ml-2 rounded-full 
        cursor-pointer transition-opacity duration-200
        hover:opacity-80
        align-middle -translate-y-0.5 
        ${bgColor} ${textColor}
      `}
    >
      <span className="text-[#808080] dark:text-[#969696] text-xs font-family-satoshi leading-none pb-0.5">
        sources
      </span>
    </button>
  );
};

export default CitationBubbles;