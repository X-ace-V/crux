import { memo } from 'react';
/** Full-screen image preview overlay — portalled to document.body to escape any parent clipping. */

import { createPortal } from 'react-dom';
import LogoWhite from '../../assets/logo-white.svg';

interface Props {
  src: string;
  onClose: () => void;
  showWatermark?: boolean;
}

const ImageLightbox = ({ src, onClose, showWatermark }: Props) => {
  return createPortal(
    <div
      className="fixed inset-0 z-9999 flex items-center justify-center bg-black/95"
      onClick={onClose}
      data-overlay-interactive
    >
      <button
        onClick={onClose}
        className="absolute top-5 right-5 w-10 h-10 rounded-full bg-transparent hover:bg-white/10 flex items-center justify-center text-white cursor-pointer transition-colors"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <img
          src={src}
          alt="Preview"
          crossOrigin={src.startsWith('blob:') ? undefined : 'use-credentials'}
          className="max-w-[70vw] max-h-[75vh] object-contain rounded-lg"
        />
        {showWatermark && (
          <img
            src={LogoWhite}
            alt=""
            className="absolute bottom-4 right-4 pointer-events-none select-none"
            style={{ width: '28px', height: '36px', opacity: 0.65 }}
            draggable={false}
          />
        )}
      </div>
    </div>,
    document.body,
  );
};

export default memo(ImageLightbox);
