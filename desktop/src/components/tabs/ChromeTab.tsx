import { useState } from 'react';
import plusWhite from '../../assets/plus-white.svg';

interface ChromeTabProps {
  title: string;
  isActive: boolean;
  showLeftSeparator: boolean;
  onClick: () => void;
  onClose: (e: React.MouseEvent) => void;
}

// Active tab background — must match the content area (dark-bg: #141414)
const TAB_BG = '#141414';
// Radius for the inverse concave cutout curves at the bottom
const CURVE_R = 7;

const ChromeTab = ({ title, isActive, showLeftSeparator, onClick, onClose }: ChromeTabProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const showClose = isActive || isHovered;

  return (
    <div
      className="relative shrink-0"
      style={{
        zIndex: isActive ? 2 : 1,
        // Extra horizontal margin to make room for the concave curves
        paddingLeft: isActive ? CURVE_R : 0,
        paddingRight: isActive ? CURVE_R : 0,
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Separator line between inactive tabs */}
      {showLeftSeparator && !isActive && (
        <div
          className="absolute top-[6px] bottom-[6px] left-0 w-px bg-white/[0.12]"
          style={{ zIndex: 3 }}
        />
      )}

      {/* Main tab body */}
      <button
        onClick={onClick}
        className={`
          relative h-[34px] min-w-[52px] max-w-[220px] px-3 flex items-center gap-1.5
          rounded-t-[8px] transition-colors duration-150 cursor-pointer
          ${isActive
            ? ''
            : isHovered
              ? 'bg-white/[0.06]'
              : 'bg-transparent'
          }
        `}
        style={{
          ...(isActive ? { backgroundColor: TAB_BG } : {}),
          WebkitAppRegion: 'no-drag',
        } as React.CSSProperties}
      >
        {/* Tab title */}
        <span
          className={`
            text-[13px] leading-tight truncate select-none flex-1 text-left
            ${isActive ? 'text-white/90' : 'text-white/50'}
          `}
        >
          {title}
        </span>

        {/* Close button — rotated plus icon as × */}
        <div
          onClick={showClose ? onClose : undefined}
          className={`
            w-[18px] h-[18px] flex items-center justify-center rounded-full
            shrink-0 transition-all duration-100
            ${showClose
              ? 'opacity-100 hover:bg-white/[0.12] cursor-pointer'
              : 'opacity-0 pointer-events-none'
            }
          `}
          title="Close tab"
        >
          <img
            src={plusWhite}
            alt="Close"
            className="w-[9px] h-[9px] opacity-60"
            style={{ transform: 'rotate(45deg)' }}
          />
        </div>
      </button>

      {/* Bottom-left inverse concave curve (active tab only) */}
      {isActive && (
        <div
          className="absolute bottom-0 pointer-events-none"
          style={{
            left: 0,
            width: CURVE_R,
            height: CURVE_R,
            background: `radial-gradient(circle ${CURVE_R}px at 0 0, transparent ${CURVE_R - 0.5}px, ${TAB_BG} ${CURVE_R}px)`,
          }}
        />
      )}

      {/* Bottom-right inverse concave curve (active tab only) */}
      {isActive && (
        <div
          className="absolute bottom-0 pointer-events-none"
          style={{
            right: 0,
            width: CURVE_R,
            height: CURVE_R,
            background: `radial-gradient(circle ${CURVE_R}px at ${CURVE_R}px 0, transparent ${CURVE_R - 0.5}px, ${TAB_BG} ${CURVE_R}px)`,
          }}
        />
      )}
    </div>
  );
};

export default ChromeTab;
