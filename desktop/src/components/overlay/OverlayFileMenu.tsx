import { useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import type { Attachment } from '../../types/chat';

interface OverlayFileMenuProps {
  isOpen: boolean;
  onClose: () => void;
  attachments: Attachment[];
  onRemove: (id: string) => void;
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
}

const OverlayFileMenu = ({ isOpen, onClose, attachments, onRemove, anchorRect, direction }: OverlayFileMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  if (!isOpen || !anchorRect || attachments.length === 0) return null;

  const closeIcon = isDark ? PlusWhite : PlusBlack;
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-white/10' : 'hover:bg-white/30';

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: anchorRect.left,
    zIndex: 10002,
    minWidth: anchorRect.width,
  };

  if (direction === 'above') {
    menuStyle.bottom = window.innerHeight - anchorRect.top + 8;
  } else {
    menuStyle.top = anchorRect.bottom + 8;
  }

  const truncateName = (name: string, max: number = 28) => {
    if (name.length <= max) return name;
    const ext = name.lastIndexOf('.');
    if (ext > 0 && name.length - ext <= 6) {
      const extStr = name.slice(ext);
      return name.slice(0, max - extStr.length - 3) + '...' + extStr;
    }
    return name.slice(0, max - 3) + '...';
  };

  return (
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-56 rounded-xl overflow-hidden overlay-animate-in
      backdrop-blur-2xl bg-white/15 dark:bg-[#1a1a1a]/80
      border border-white/20 dark:border-white/10 shadow-2xl
      flex flex-col pointer-events-auto
    ">
      {attachments.map((att) => (
        <div
          key={att.id}
          className={`
            w-full px-4 py-2.5 flex items-center justify-between gap-2 transition-colors text-sm font-family-satoshi
            ${textColor} ${hoverColor} group
          `}
        >
          <span className="truncate flex-1 opacity-80">
            {truncateName(att.file.name)}
          </span>
          <button
            onClick={() => onRemove(att.id)}
            className="w-5 h-5 flex items-center justify-center rounded-full cursor-pointer
              opacity-50 hover:opacity-100 transition-opacity shrink-0"
          >
            <img src={closeIcon} alt="Remove" className="w-3 h-3 rotate-45" />
          </button>
        </div>
      ))}
    </div>
  );
};

export default OverlayFileMenu;
