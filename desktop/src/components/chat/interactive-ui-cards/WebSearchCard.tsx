import { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { API_BASE_URL } from '../../../api/axiosClient';
import type { McpAppCardProps } from './shared';

/** Proxy an image URL through the backend to avoid CORS / hotlinking issues */
const proxyImage = (url: string) =>
  `${API_BASE_URL}/mcp/image-proxy?url=${encodeURIComponent(url)}`;

// ─── Full-Page Lightbox Gallery ───────────────────────────────────────────────

interface LightboxProps {
  images: { url: string; description?: string }[];
  startIndex: number;
  onClose: () => void;
}

const Lightbox = ({ images, startIndex, onClose }: LightboxProps) => {
  const [currentIndex, setCurrentIndex] = useState(startIndex);
  const total = images.length;
  const current = images[currentIndex];

  const goNext = useCallback(() => {
    setCurrentIndex((i) => (i + 1) % total);
  }, [total]);

  const goPrev = useCallback(() => {
    setCurrentIndex((i) => (i - 1 + total) % total);
  }, [total]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, goNext, goPrev]);

  if (!current) return null;

  return createPortal(
    <div
      className="fixed inset-0 flex flex-col"
      style={{ zIndex: 99999, backgroundColor: 'rgba(0,0,0,0.97)' }}
      onClick={onClose}
      data-overlay-interactive
    >
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-8 right-6 z-10 w-10 h-10 flex items-center justify-center rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>

      {/* Main image area */}
      <div
        className="flex-1 flex items-center justify-center p-12 min-h-0"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          key={current.url}
          src={proxyImage(current.url)}
          alt={current.description || ''}
          className="max-w-full max-h-full object-contain rounded-lg select-none"
          draggable={false}
        />
      </div>

      {/* Bottom bar */}
      <div
        className="flex items-center justify-between px-6 pb-5 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Description */}
        <div className="max-w-[50%]">
          {current.description && (
            <p className="text-white/80 text-sm truncate">{current.description}</p>
          )}
        </div>

        {/* Navigation */}
        {total > 1 && (
          <div className="flex items-center gap-3">
            <button
              onClick={goPrev}
              className="w-8 h-8 flex items-center justify-center rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <span className="text-white/60 text-sm font-medium tabular-nums">
              {currentIndex + 1} of {total}
            </span>
            <button
              onClick={goNext}
              className="w-8 h-8 flex items-center justify-center rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

// ─── Main Card ────────────────────────────────────────────────────────────────

const MAX_GRID_IMAGES = 3;

const WebSearchCard = ({ app }: McpAppCardProps) => {
  const allImages = app.images || [];

  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const handleImgError = useCallback((idx: number) => {
    setImgErrors((prev) => new Set(prev).add(idx));
  }, []);

  // Only show images that loaded successfully — no placeholders
  const validImages = allImages.filter((_, i) => !imgErrors.has(i));
  const gridImages = validImages.slice(0, MAX_GRID_IMAGES);
  const hasImages = gridImages.length > 0;
  const extraCount = validImages.length > MAX_GRID_IMAGES ? validImages.length - MAX_GRID_IMAGES : 0;

  if (!hasImages) return null;

  const isSingle = gridImages.length === 1;
  const isDouble = gridImages.length === 2;
  const isTriple = gridImages.length >= 3;

  const openLightbox = (gridIdx: number) => {
    // Map grid index to validImages index (grid is a slice of validImages)
    setLightboxIndex(gridIdx);
  };

  return (
    <>
      <div className="my-3" style={{ maxWidth: '75%' }}>
        {/* Claude-style masonry: 1 large left + 2 stacked right */}
        <div
          className="overflow-hidden rounded-xl"
          style={{
            display: 'grid',
            gap: '2px',
            gridTemplateColumns: isSingle ? '1fr' : isDouble ? '1fr 1fr' : '1.15fr 0.85fr',
            gridTemplateRows: isTriple ? '1fr 1fr' : '1fr',
            height: isSingle ? '220px' : '300px',
          }}
        >
          {gridImages.map((img, i) => (
            <div
              key={i}
              className={`relative overflow-hidden cursor-pointer group ${
                isTriple && i === 0 ? 'row-span-2' : ''
              }`}
              onClick={() => openLightbox(i)}
            >
              <img
                src={proxyImage(img.url)}
                alt={img.description || ''}
                className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                loading="lazy"
                onError={() => {
                  const origIdx = allImages.indexOf(img);
                  if (origIdx >= 0) handleImgError(origIdx);
                }}
              />

              {/* Description pill overlay */}
              {img.description && (
                <div className="absolute bottom-1.5 left-1.5 bg-black/60 backdrop-blur-sm rounded-full px-2.5 py-0.5 max-w-[85%]">
                  <span className="text-[11px] text-white/90 truncate block">
                    {img.description}
                  </span>
                </div>
              )}

              {/* Extra count badge on last grid image */}
              {i === gridImages.length - 1 && extraCount > 0 && (
                <div className="absolute bottom-1.5 right-1.5 flex items-center gap-0.5 bg-black/60 backdrop-blur-sm rounded-full px-2 py-0.5">
                  <svg className="w-3 h-3 text-white/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14" />
                  </svg>
                  <span className="text-[10px] text-white/80 font-medium">+{extraCount}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Lightbox Gallery — pass only valid images, renders at document root level z */}
      {lightboxIndex !== null && (
        <Lightbox
          images={validImages}
          startIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
};

export default WebSearchCard;
