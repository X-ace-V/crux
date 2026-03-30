import { createPortal } from 'react-dom';

interface Props {
  src: string;
  onClose: () => void;
}

const ImageLightbox = ({ src, onClose }: Props) => {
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
      <img
        src={src}
        alt="Preview"
        crossOrigin={src.startsWith('blob:') ? undefined : 'use-credentials'}
        className="max-w-[90%] max-h-[90vh] object-contain rounded-lg"
        onClick={(e) => e.stopPropagation()}
      />
    </div>,
    document.body,
  );
};

export default ImageLightbox;
