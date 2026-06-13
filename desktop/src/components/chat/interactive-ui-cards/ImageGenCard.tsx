import { useState, useCallback, memo} from 'react';
import { useTheme } from '../../../context/ThemeContext';
import { getUploadedImageUrl } from '../../../api/workspaceApi';
import ImageLightbox from '../../uploads/ImageLightbox';
import LogoWhite from '../../../assets/logo-white.svg';
import DownloadWhite from '../../../assets/download-white.svg';
import type { McpAppCardProps } from './shared';

const loadedImageUrls = new Set<string>();
const failedImageUrls = new Set<string>();

/** Download the generated image after compositing the Crux watermark client-side. */
async function downloadWithWatermark(imageUrl: string, logoSrc: string, filename: string) {
  const img = new Image();
  img.crossOrigin = 'use-credentials';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = imageUrl;
  });

  const logo = new Image();
  await new Promise<void>((resolve, reject) => {
    logo.onload = () => resolve();
    logo.onerror = () => reject(new Error('Failed to load logo'));
    logo.src = logoSrc;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  // Scale the watermark with the generated asset so it stays readable across sizes.
  const logoH = Math.max(40, img.naturalHeight * 0.06);
  const logoW = logoH * (logo.naturalWidth / logo.naturalHeight);
  const padding = Math.max(12, img.naturalHeight * 0.02);
  ctx.globalAlpha = 0.55;
  ctx.drawImage(logo, img.naturalWidth - logoW - padding, img.naturalHeight - logoH - padding, logoW, logoH);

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
  const isRunning = app.toolStatus === 'running' || app.toolStatus === 'pending';
  const isCompleted = app.toolStatus === 'completed' || !app.toolStatus;
  const hasImage = isCompleted && !!app.imageId && app.imageSuccess !== false;
  const hasError = isCompleted && (!!app.imageError || app.imageSuccess === false);
  const hasWarning = !!app.imageWarning;
  const imageUrl = app.imageId ? getUploadedImageUrl(app.imageId) : '';
  const prompt = app.imagePrompt || app.toolName || '';
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(() => imageUrl && loadedImageUrls.has(imageUrl) ? imageUrl : null);
  const [failedUrl, setFailedUrl] = useState<string | null>(() => imageUrl && failedImageUrls.has(imageUrl) ? imageUrl : null);
  const imageLoaded = !!imageUrl && (loadedUrl === imageUrl || loadedImageUrls.has(imageUrl));
  const imageError = !!imageUrl && (failedUrl === imageUrl || failedImageUrls.has(imageUrl));

  const handleDownload = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    const name = prompt ? prompt.slice(0, 40).replace(/[^a-zA-Z0-9 ]/g, '').trim().replace(/\s+/g, '-') : 'crux-image';
    downloadWithWatermark(imageUrl, LogoWhite, `${name}.png`).catch(console.error);
  }, [imageUrl, prompt]);

  if (isRunning) {
    return (
      <div className="mt-3 mb-2 max-w-md">
        <div
          className={`image-gen-shimmer rounded-xl overflow-hidden border ${
            isDark ? 'border-white/6' : 'border-black/6'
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
          style={{ aspectRatio: imageLoaded ? undefined : aspectRatio, maxHeight: '400px' }}
          onClick={() => setLightboxOpen(true)}
        >
          <img
            src={imageUrl}
            alt={prompt}
            className={`w-full object-contain transition-opacity duration-300 ${
              imageLoaded ? 'opacity-100' : 'opacity-0 absolute inset-0 w-full h-full'
            }`}
            style={{ maxHeight: '400px' }}
            decoding="async"
            onLoad={() => {
              loadedImageUrls.add(imageUrl);
              setLoadedUrl(imageUrl);
            }}
            onError={() => {
              failedImageUrls.add(imageUrl);
              setFailedUrl(imageUrl);
            }}
          />

          {imageError && (
            <div className="flex items-center justify-center p-8">
              <p className={`text-sm ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                Failed to load image
              </p>
            </div>
          )}

          {imageLoaded && (
            <button
              onClick={handleDownload}
              className="absolute top-2.5 right-2.5 w-8 h-8 flex items-center justify-center rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:bg-black/70"
              title="Download with watermark"
            >
              <img src={DownloadWhite} alt="" className="w-4 h-4 select-none" draggable={false} />
            </button>
          )}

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

  return null;
};

export default memo(ImageGenCard);
