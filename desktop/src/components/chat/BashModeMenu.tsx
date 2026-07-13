import { useRef, useEffect, memo } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import type { BashMode } from '../../types/workspace';

interface BashModeOption {
  mode: BashMode;
  label: string;
  hint: string;
}

// Order: default (No Access) first, matching how every session starts.
export const BASH_MODE_OPTIONS: BashModeOption[] = [
  { mode: 'no_access', label: 'No Access', hint: 'Ask me before every command' },
  { mode: 'full_access', label: 'Full Access', hint: 'Run commands without asking' },
];

interface BashModeMenuProps {
  isOpen: boolean;
  onClose: () => void;
  current: BashMode;
  onSelect: (mode: BashMode) => void;
  /** Fixed-position anchor for desktop (portal mode). */
  anchorRect?: DOMRect | null;
  /** Overlay mode: render above/below anchor. */
  direction?: 'above' | 'below';
  /** When true, uses overlay glass styling instead of theme-aware styling. */
  overlay?: boolean;
}

const BashModeMenu = ({
  isOpen,
  onClose,
  current,
  onSelect,
  anchorRect,
  direction = 'above',
  overlay = false,
}: BashModeMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const renderRows = (containerCls: string, selectedBg: string, textCls: string, subCls: string, hoverCls: string) => (
    <div ref={menuRef} className={containerCls}>
      {BASH_MODE_OPTIONS.map((opt) => {
        const isSelected = opt.mode === current;
        return (
          <button
            key={opt.mode}
            onClick={() => { onSelect(opt.mode); onClose(); }}
            className={`
              w-full px-2.5 py-1.5 rounded-lg text-left font-family-satoshi transition-colors cursor-pointer
              flex flex-col gap-0.5
              ${isSelected ? selectedBg : ''} ${hoverCls}
            `}
          >
            <span className={`text-xs ${textCls}`}>{opt.label}</span>
            <span className={`text-[10px] ${subCls}`}>{opt.hint}</span>
          </button>
        );
      })}
    </div>
  );

  // ── Overlay variant ──
  if (overlay) {
    if (!anchorRect) return null;
    const availW = window.screen?.availWidth || window.innerWidth;
    const menuStyle: React.CSSProperties = {
      position: 'fixed',
      left: Math.max(8, Math.min(anchorRect.left, availW - window.screenX - 188)),
      width: 180,
      zIndex: 10003,
    };
    if (direction === 'above') {
      menuStyle.bottom = window.innerHeight - anchorRect.top + 6;
    } else {
      menuStyle.top = anchorRect.bottom + 6;
    }

    return createPortal(
      <>
        <div className="fixed inset-0 z-10002 pointer-events-auto" data-overlay-interactive onClick={onClose} />
        <div style={menuStyle} data-overlay-interactive>
          {renderRows(
            `rounded-xl py-1.5 px-1.5 shadow-2xl pointer-events-auto bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150 border border-white/20 overlay-animate-in`,
            'bg-white/10',
            'text-white',
            'text-white/50',
            'hover:bg-white/10',
          )}
        </div>
      </>,
      document.body,
    );
  }

  // ── Desktop variant ──
  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]/10' : 'border-[#C0B6B6]/10';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const subColor = isDark ? 'text-white/45' : 'text-[#3D3D3A]/50';
  const hoverColor = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-tint';
  const selectedBg = isDark ? 'bg-accent-dark-surface' : 'bg-accent-tint';

  if (anchorRect) {
    const menuStyle: React.CSSProperties = {
      position: 'fixed',
      left: Math.max(8, Math.min(anchorRect.left - 60, window.innerWidth - 188)),
      bottom: window.innerHeight - anchorRect.top + 6,
      width: 180,
      zIndex: 9999,
    };

    return createPortal(
      <div style={menuStyle} data-bash-mode-menu>
        {renderRows(
          `rounded-xl py-1.5 px-1.5 shadow-lg border-[0.5px] ${containerBg} ${borderColor}`,
          selectedBg,
          textColor,
          subColor,
          hoverColor,
        )}
      </div>,
      document.body,
    );
  }

  return renderRows(
    `absolute bottom-12 right-0 w-44 rounded-xl py-1.5 px-1.5 shadow-lg border-[0.5px] z-50 ${containerBg} ${borderColor}`,
    selectedBg,
    textColor,
    subColor,
    hoverColor,
  );
};

export default memo(BashModeMenu);
