import { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { getLocalBaseUrlSync } from '../lib/constants';
import { getLocalTokenSync } from '../lib/localToken';
import type { WebSearchImage } from '../types/chat';

/** Proxy an image URL through the backend to avoid CORS / hotlinking issues.
 *  Uses the discovered local port when available (extension typically has it
 *  cached from the first api.ts call). Before discovery completes we fall
 *  back to the original URL — it may fail CORS but at least won't 404 on a
 *  port the local backend isn't listening on. */
const proxyImage = (url: string) => {
  const base = getLocalBaseUrlSync();
  if (!base) return url;
  const token = getLocalTokenSync();
  return `${base}/api/mcp/image-proxy?url=${encodeURIComponent(url)}${token ? `&token=${token}` : ''}`;
};

// ── Full-Page Lightbox Gallery ──────────────────────────────────────────────

interface LightboxProps {
  images: WebSearchImage[];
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
    >
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-6 right-4 z-10 w-9 h-9 flex items-center justify-center rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>

      {/* Main image area */}
      <div
        className="flex-1 flex items-center justify-center p-8 min-h-0"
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
        className="flex items-center justify-between px-4 pb-4 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Description */}
        <div className="max-w-[55%]">
          {current.description && (
            <p className="text-white/80 text-xs truncate">{current.description}</p>
          )}
        </div>

        {/* Navigation */}
        {total > 1 && (
          <div className="flex items-center gap-2">
            <button
              onClick={goPrev}
              className="w-7 h-7 flex items-center justify-center rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <span className="text-white/60 text-xs font-medium tabular-nums">
              {currentIndex + 1} of {total}
            </span>
            <button
              onClick={goNext}
              className="w-7 h-7 flex items-center justify-center rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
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

// ── Main Card ───────────────────────────────────────────────────────────────

const MAX_GRID_IMAGES = 3;

interface WebSearchCardProps {
  images: WebSearchImage[];
}

const WebSearchCard = ({ images: allImages }: WebSearchCardProps) => {
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const handleImgError = useCallback((idx: number) => {
    setImgErrors((prev) => new Set(prev).add(idx));
  }, []);

  // Only show images that loaded successfully
  const validImages = allImages.filter((_, i) => !imgErrors.has(i));
  const gridImages = validImages.slice(0, MAX_GRID_IMAGES);
  const hasImages = gridImages.length > 0;
  const extraCount = validImages.length > MAX_GRID_IMAGES ? validImages.length - MAX_GRID_IMAGES : 0;

  if (!hasImages) return null;

  const isSingle = gridImages.length === 1;
  const isDouble = gridImages.length === 2;
  const isTriple = gridImages.length >= 3;

  return (
    <>
      <div className="my-2">
        {/* Masonry grid: 1 large left + 2 stacked right */}
        <div
          className="overflow-hidden rounded-xl"
          style={{
            display: 'grid',
            gap: '2px',
            gridTemplateColumns: isSingle ? '1fr' : isDouble ? '1fr 1fr' : '1.15fr 0.85fr',
            gridTemplateRows: isTriple ? '1fr 1fr' : '1fr',
            height: isSingle ? '180px' : '240px',
          }}
        >
          {gridImages.map((img, i) => (
            <div
              key={i}
              className={`relative overflow-hidden cursor-pointer group ${
                isTriple && i === 0 ? 'row-span-2' : ''
              }`}
              onClick={() => setLightboxIndex(i)}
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
                <div className="absolute bottom-1 left-1 bg-black/60 backdrop-blur-sm rounded-full px-2 py-0.5 max-w-[85%]">
                  <span className="text-[10px] text-white/90 truncate block">
                    {img.description}
                  </span>
                </div>
              )}

              {/* Extra count badge on last grid image */}
              {i === gridImages.length - 1 && extraCount > 0 && (
                <div className="absolute bottom-1 right-1 flex items-center gap-0.5 bg-black/60 backdrop-blur-sm rounded-full px-1.5 py-0.5">
                  <svg className="w-2.5 h-2.5 text-white/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14" />
                  </svg>
                  <span className="text-[9px] text-white/80 font-medium">+{extraCount}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Lightbox Gallery */}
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
