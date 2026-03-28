import { useState } from 'react';
import type { Message, ChatImage } from '../types/chat';
import InlineSteps from './InlineSteps';
import CopyButton from './CopyButton';

interface Props {
  message: Message;
}

export default function MessageBubble({ message }: Props) {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  if (message.role === 'user') {
    const images = message.images;
    const hasImages = images && images.length > 0;

    return (
      <div className="flex flex-col items-end mb-4 animate-fade-in">
        {/* Image grid above text bubble */}
        {hasImages && (
          <ImageGrid images={images} onImageClick={setLightboxSrc} />
        )}
        {message.content && (
          <div className="max-w-[75%] px-4 py-2.5 rounded-xl bg-accent-surface dark:bg-accent-dark-surface text-light-text-primary dark:text-white text-sm font-satoshi whitespace-pre-wrap wrap-break-word">
            {message.content}
          </div>
        )}
        {lightboxSrc && (
          <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />
        )}
      </div>
    );
  }

  // Assistant message
  const hasBlocks = message.inlineBlocks && message.inlineBlocks.length > 0;

  return (
    <div className="mb-4 animate-fade-in text-light-text-primary dark:text-white">
      {hasBlocks ? (
        <InlineSteps
          blocks={message.inlineBlocks!}
          isStreaming={message.isStreaming}
        />
      ) : message.isStreaming ? (
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-medium font-satoshi animate-text-shimmer">
            Thinking
          </span>
        </div>
      ) : message.content ? (
        <div className="text-sm font-satoshi leading-relaxed">
          {message.content}
        </div>
      ) : null}

      {/* Copy button — only after streaming completes and there's content */}
      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start gap-2 animate-fade-in">
          <CopyButton text={message.content} />
        </div>
      )}
    </div>
  );
}

/** Resolve image source — blob URL (live) or base64 data URL (history) */
function getImageSrc(img: ChatImage): string {
  return img.url || '';
}

/** Grid of image thumbnails — 1 image: full width, 2+: 2-column grid */
function ImageGrid({ images, onImageClick }: { images: ChatImage[]; onImageClick: (src: string) => void }) {
  const isSingle = images.length === 1;

  return (
    <div
      className={`mb-2 max-w-[75%] ${
        isSingle ? '' : 'grid grid-cols-2 gap-1'
      } rounded-xl overflow-hidden`}
    >
      {images.map((img) => {
        const src = getImageSrc(img);
        return (
          <button
            key={img.id}
            onClick={() => onImageClick(src)}
            className="cursor-pointer overflow-hidden rounded-lg focus:outline-none"
          >
            <img
              src={src}
              alt={img.name}
              className={`w-full object-cover ${isSingle ? 'max-h-60 rounded-xl' : 'aspect-square'}`}
            />
          </button>
        );
      })}
    </div>
  );
}

/** Full-screen image overlay */
function ImageLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-9999 flex items-center justify-center bg-black/95"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 w-8 h-8 rounded-full bg-transparent hover:bg-white/20 flex items-center justify-center text-white text-lg cursor-pointer transition-colors"
      >
        ×
      </button>
      <img
        src={src}
        alt="Full view"
        className="max-w-[90%] max-h-[90vh] object-contain rounded-lg"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}
