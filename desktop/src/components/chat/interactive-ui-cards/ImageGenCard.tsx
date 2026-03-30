import { useState, useCallback } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import { getUploadedImageUrl } from '../../../api/coworkApi';
import ImageLightbox from '../../uploads/ImageLightbox';
import LogoWhite from '../../../assets/logo-white.svg';
import type { McpAppCardProps } from './shared';

/** Download image with Crux watermark baked in via canvas compositing */
async function downloadWithWatermark(imageUrl: string, logoSrc: string, filename: string) {
  // Load the image
  const img = new Image();
  img.crossOrigin = 'use-credentials';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = imageUrl;
  });

  // Load the logo
  const logo = new Image();
  await new Promise<void>((resolve, reject) => {
    logo.onload = () => resolve();
    logo.onerror = () => reject(new Error('Failed to load logo'));
    logo.src = logoSrc;
  });

  // Draw on canvas
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  // Draw watermark — bottom-right, proportional to image size
  const logoH = Math.max(40, img.naturalHeight * 0.06);
  const logoW = logoH * (logo.naturalWidth / logo.naturalHeight);
  const padding = Math.max(12, img.naturalHeight * 0.02);
  ctx.globalAlpha = 0.55;
  ctx.drawImage(logo, img.naturalWidth - logoW - padding, img.naturalHeight - logoH - padding, logoW, logoH);

  // Export and download
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
}

const ImageGenCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  const isRunning = app.toolStatus === 'running' || app.toolStatus === 'pending';
  const isCompleted = app.toolStatus === 'completed' || !app.toolStatus;
  const hasImage = isCompleted && !!app.imageId && app.imageSuccess !== false;
  const hasError = isCompleted && (!!app.imageError || app.imageSuccess === false);
  const hasWarning = !!app.imageWarning;
  const imageUrl = app.imageId ? getUploadedImageUrl(app.imageId) : '';
  const prompt = app.imagePrompt || app.toolName || '';

  const handleDownload = useCallback((e: React.MouseEvent) => {
    e.stopPropagation(); // Don't open lightbox
    const name = prompt ? prompt.slice(0, 40).replace(/[^a-zA-Z0-9 ]/g, '').trim().replace(/\s+/g, '-') : 'crux-image';
    downloadWithWatermark(imageUrl, LogoWhite, `${name}.png`).catch(console.error);
  }, [imageUrl, prompt]);

  // --- Loading shimmer state ---
  if (isRunning) {
    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`image-gen-shimmer rounded-xl overflow-hidden border ${
            isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'
          }`}
          style={{
            aspectRatio: app.imageAspectRatio === '16:9' ? '16/9'
              : app.imageAspectRatio === '9:16' ? '9/16'
              : app.imageAspectRatio === '4:3' ? '4/3'
              : app.imageAspectRatio === '3:4' ? '3/4'
              : '1/1',
            maxHeight: '400px',
          }}
        />
      </div>
    );
  }

  // --- Error state ---
  if (hasError) {
    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`rounded-xl p-4 ${
            isDark ? 'bg-red-950/30 border border-red-900/40' : 'bg-red-50 border border-red-200'
          }`}
        >
          <p className={`text-sm ${isDark ? 'text-red-400' : 'text-red-600'}`}>
            {app.imageError || 'Image generation failed.'}
          </p>
        </div>
      </div>
    );
  }

  // --- Warning state (no API key) ---
  if (hasWarning) {
    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`rounded-xl p-4 ${
            isDark ? 'bg-yellow-950/30 border border-yellow-900/40' : 'bg-yellow-50 border border-yellow-200'
          }`}
        >
          <p className={`text-sm ${isDark ? 'text-yellow-400' : 'text-yellow-700'}`}>
            {app.imageWarning}
          </p>
        </div>
      </div>
    );
  }

  // --- Completed with image ---
  if (hasImage) {
    const aspectRatio = app.imageAspectRatio === '16:9' ? '16/9'
      : app.imageAspectRatio === '9:16' ? '9/16'
      : app.imageAspectRatio === '4:3' ? '4/3'
      : app.imageAspectRatio === '3:4' ? '3/4'
      : '1/1';

    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`relative rounded-xl overflow-hidden cursor-pointer image-gen-reveal group ${
            !imageLoaded && !imageError ? 'image-gen-shimmer' : ''
          } ${isDark ? 'border border-[#333]' : 'border border-[#e0e0e0]'}`}
          style={!imageLoaded && !imageError ? { aspectRatio, maxHeight: '400px' } : undefined}
          onClick={() => setLightboxOpen(true)}
        >
          {/* Image — absolute + invisible while loading, normal flow once loaded */}
          <img
            src={imageUrl}
            alt={prompt}
            className={`w-full object-contain transition-opacity duration-300 ${
              imageLoaded ? 'opacity-100' : 'opacity-0 absolute inset-0 w-full h-full'
            }`}
            style={{ maxHeight: '400px' }}
            onLoad={() => setImageLoaded(true)}
            onError={() => setImageError(true)}
          />

          {imageError && (
            <div className="flex items-center justify-center p-8">
              <p className={`text-sm ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                Failed to load image
              </p>
            </div>
          )}

          {/* Download button — top-right, visible on hover */}
          {imageLoaded && (
            <button
              onClick={handleDownload}
              className="absolute top-2.5 right-2.5 w-8 h-8 flex items-center justify-center rounded-full bg-black/50 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:bg-black/70"
              title="Download with watermark"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            </button>
          )}

          {/* Watermark — Crux logo, bottom-right */}
          {imageLoaded && (
            <img
              src={LogoWhite}
              alt=""
              className="absolute bottom-3 right-3 pointer-events-none select-none"
              style={{ width: '24px', height: '32px', opacity: 0.65 }}
              draggable={false}
            />
          )}
        </div>

        {/* Lightbox */}
        {lightboxOpen && (
          <ImageLightbox
            src={imageUrl}
            onClose={() => setLightboxOpen(false)}
            showWatermark
          />
        )}
      </div>
    );
  }

  // Fallback — no image, no error (shouldn't happen)
  return null;
};

export default ImageGenCard;
