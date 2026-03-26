import { useState } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import { getUploadedImageUrl } from '../../../api/coworkApi';
import ImageLightbox from '../../uploads/ImageLightbox';
import LogoWhite from '../../../assets/logo-white.svg';
import type { McpAppCardProps } from './shared';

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

  // --- Loading shimmer state ---
  if (isRunning) {
    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`image-gen-shimmer rounded-xl overflow-hidden ${
            isDark ? 'border border-[#333]' : 'border border-[#ddd]'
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
    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`relative rounded-xl overflow-hidden cursor-pointer image-gen-reveal ${
            isDark ? 'border border-[#333]' : 'border border-[#e0e0e0]'
          }`}
          onClick={() => setLightboxOpen(true)}
        >
          {/* Shimmer placeholder until image loads */}
          {!imageLoaded && !imageError && (
            <div
              className="image-gen-shimmer"
              style={{
                aspectRatio: app.imageAspectRatio === '16:9' ? '16/9'
                  : app.imageAspectRatio === '9:16' ? '9/16'
                  : app.imageAspectRatio === '4:3' ? '4/3'
                  : app.imageAspectRatio === '3:4' ? '3/4'
                  : '1/1',
                maxHeight: '400px',
              }}
            />
          )}

          {/* Generated image */}
          <img
            src={imageUrl}
            alt={prompt}
            className={`w-full object-contain transition-opacity duration-300 ${
              imageLoaded ? 'opacity-100' : 'opacity-0 absolute inset-0'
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

          {/* Watermark — Crux logo, bottom-right, low opacity */}
          {imageLoaded && (
            <img
              src={LogoWhite}
              alt=""
              className="absolute bottom-3 right-3 pointer-events-none select-none"
              style={{ width: '32px', height: '32px', opacity: 0.15 }}
              draggable={false}
            />
          )}
        </div>

        {/* Lightbox */}
        {lightboxOpen && (
          <ImageLightbox
            src={imageUrl}
            onClose={() => setLightboxOpen(false)}
          />
        )}
      </div>
    );
  }

  // Fallback — no image, no error (shouldn't happen)
  return null;
};

export default ImageGenCard;
