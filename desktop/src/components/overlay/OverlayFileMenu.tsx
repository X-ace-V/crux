import { useRef, useEffect, memo} from 'react';
import { createPortal } from 'react-dom';
import PlusWhite from '../../assets/plus-white.svg';
import type { Attachment } from '../../types/chat';
import FadeClip from '../common/FadeClip';

interface OverlayFileMenuProps {
  isOpen: boolean;
  onClose: () => void;
  attachments: Attachment[];
  onRemove: (id: string) => void;
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
}

const OverlayFileMenu = ({ isOpen, onClose, attachments, onRemove, anchorRect, direction }: OverlayFileMenuProps) => {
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

  // Portal to <body>: the pill's drag-offset `transform` would otherwise anchor
  // this `position: fixed` menu to the pill instead of the viewport.
  return createPortal(
    <div ref={menuRef} style={menuStyle} data-overlay-interactive data-overlay-submenu className="
      w-44 rounded-xl overflow-y-auto max-h-72 custom-scrollbar overlay-animate-in
      overlay-frost
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5 pointer-events-auto
    ">
      {attachments.map((att) => (
        <div
          key={att.id}
          className="
            w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors text-xs font-family-satoshi
            text-white hover:bg-white/10 group
          "
        >
          <FadeClip className="flex-1 opacity-80">
            {truncateName(att.file?.name || att.name || att.id)}
          </FadeClip>
          <button
            onClick={() => onRemove(att.id)}
            className="w-4 h-4 flex items-center justify-center rounded-full cursor-pointer
              opacity-50 hover:opacity-100 transition-opacity shrink-0"
          >
            <img src={PlusWhite} alt="Remove" className="w-2.5 h-2.5 rotate-45" />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
};

export default memo(OverlayFileMenu);
