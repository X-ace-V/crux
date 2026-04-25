/**
 * Single Chrome-style tab — shows title, highlights on active/hover,
 * and reveals a close button (rotated plus icon) on interaction.
 */

import { useState, memo} from 'react';
import plusWhite from '../../assets/plus-white.svg';

interface ChromeTabProps {
  title: string;
  isActive: boolean;
  showLeftSeparator: boolean;
  onClick: () => void;
  onClose: (e: React.MouseEvent) => void;
}

const ChromeTab = ({ title, isActive, showLeftSeparator, onClick, onClose }: ChromeTabProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const showClose = isActive || isHovered;
  const showBg = isActive || isHovered;

  return (
    <div
      className="relative flex items-center min-w-0"
      style={{ flex: '1 1 0', maxWidth: 220, minWidth: 60 }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {showLeftSeparator && !isHovered && (
        <div className="absolute left-0 top-1.75 bottom-1.75 w-px bg-black/10 dark:bg-white/12" />
      )}

      <button
        onClick={onClick}
        className={`
          h-7 w-full pl-3 pr-0.5 flex items-center gap-1.5 min-w-0
          rounded-lg transition-colors duration-150 cursor-pointer
          ${isActive
            ? 'bg-[#e5e0d2] dark:bg-[#3b3b3b]'
            : isHovered
              ? 'bg-[#f0ebe0] dark:bg-[#212121]'
              : 'bg-transparent'}
        `}
        style={{ WebkitAppRegion: 'no-drag' } as unknown as React.CSSProperties}
      >
        <span
          className={`
            text-[13px] truncate select-none text-left
            ${isActive
              ? 'text-light-text-primary/90 dark:text-white/90'
              : 'text-light-text-primary/50 dark:text-white/50'}
          `}
        >
          {title}
        </span>

        <div className="flex-1" />

        <div
          onClick={showClose ? onClose : undefined}
          className={`
            w-5 h-5 flex items-center justify-center rounded-full
            shrink-0 transition-all duration-100
            ${showClose
              ? 'opacity-100 hover:bg-black/10 dark:hover:bg-white/15 cursor-pointer'
              : 'opacity-0 pointer-events-none w-0'
            }
          `}
          title="Close tab"
        >
          <img
            src={plusWhite}
            alt="Close"
            className="w-2.75 h-2.75 opacity-60 invert dark:invert-0"
            style={{ transform: 'rotate(45deg)' }}
          />
        </div>
      </button>
    </div>
  );
};

export default memo(ChromeTab);
