import { useRef, useEffect, memo } from 'react';
import { createPortal } from 'react-dom';

export interface OverlayOverflowRow {
  id: string;
  icon: React.ReactNode;
  label: string;
  /** Right-aligned current value ("Local", "Build", a chevron, …). */
  state?: React.ReactNode;
  /** Tint class for the state text (bash access uses green/red). */
  stateClassName?: string;
  disabled?: boolean;
  title?: string;
  /** Rows that hand off to another surface (dialog, submenu, popover) close the
   *  menu; state toggles keep it open so the flipped value stays visible. */
  closeOnClick?: boolean;
  /** Receives the row's own rect so submenus can anchor to it. */
  onClick: (rowRect: DOMRect) => void;
}

export interface OverlayOverflowSection {
  caption: string;
  rows: OverlayOverflowRow[];
}

interface OverlayOverflowMenuProps {
  isOpen: boolean;
  onClose: () => void;
  sections: OverlayOverflowSection[];
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
}

const MENU_WIDTH_PX = 240;
const EDGE_PAD_PX = 8;

const OverlayOverflowMenu = ({ isOpen, onClose, sections, anchorRect, direction }: OverlayOverflowMenuProps) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !anchorRect) return null;

  const visibleSections = sections.filter((section) => section.rows.length > 0);
  if (visibleSections.length === 0) return null;

  // Clamp against the SCREEN, not the content window: the overlay window grows
  // to fit this portal, so clamping to innerWidth walks the menu to the edge.
  const availWidth = window.screen?.availWidth || window.innerWidth;
  const maxLeft = availWidth - window.screenX - MENU_WIDTH_PX - EDGE_PAD_PX;
  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: Math.max(EDGE_PAD_PX, Math.min(anchorRect.left, maxLeft)),
    width: MENU_WIDTH_PX,
    zIndex: 10002,
  };
  if (direction === 'above') {
    menuStyle.bottom = window.innerHeight - anchorRect.top + EDGE_PAD_PX;
  } else {
    menuStyle.top = anchorRect.bottom + EDGE_PAD_PX;
  }

  // Portalled to <body>: the pill carries a drag-offset `transform`, and a
  // transformed ancestor makes `position: fixed` children resolve against it.
  return createPortal(
    <>
      <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
      <div
        ref={menuRef}
        style={menuStyle}
        data-overlay-interactive
        data-overlay-submenu
        className="
          rounded-xl overflow-y-auto max-h-96 custom-scrollbar overlay-animate-in
          overlay-frost
          border border-white/20 shadow-2xl
          flex flex-col py-1.5 px-1.5 pointer-events-auto
          font-family-satoshi
        "
      >
        {visibleSections.map((section) => (
          <div key={section.caption} className="flex flex-col">
            <span className="px-2 pt-1.5 pb-1 text-[10px] uppercase tracking-wider text-white/40">
              {section.caption}
            </span>
            {section.rows.map((row) => (
              <button
                key={row.id}
                onClick={(e) => {
                  const rowRect = e.currentTarget.getBoundingClientRect();
                  row.onClick(rowRect);
                  if (row.closeOnClick) onClose();
                }}
                disabled={row.disabled}
                title={row.title}
                className={`
                  w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors
                  ${row.disabled ? 'opacity-40 cursor-not-allowed' : 'hover:bg-white/10 cursor-pointer'}
                `}
              >
                <span className="w-4 h-4 flex items-center justify-center shrink-0">{row.icon}</span>
                <span className="flex-1 text-left text-[13px] text-white truncate">{row.label}</span>
                {row.state !== undefined && (
                  <span className={`text-[11px] shrink-0 ${row.stateClassName ?? 'text-white/45'}`}>
                    {row.state}
                  </span>
                )}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>,
    document.body,
  );
};

export default memo(OverlayOverflowMenu);
