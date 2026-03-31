import { memo, useState, useMemo } from 'react';
import FileChip from './FileChip';
import ImageLightbox from './ImageLightbox';
import AttachmentImage from './AttachmentImage';
import type { Attachment } from '../../types/chat';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);

/** Get a displayable name for the attachment (File object or fallback to name/id) */
const getAttName = (att: Attachment): string =>
  att.file?.name || att.name || att.id;

/** Get a displayable src URL for the attachment */
const getAttSrc = (att: Attachment): string =>
  att.file ? URL.createObjectURL(att.file) : att.url || '';

interface FileAttachmentGridProps {
  attachments: Attachment[];
  onRemove?: (id: string) => void;
}

const FileAttachmentGrid = memo(({ attachments, onRemove }: FileAttachmentGridProps) => {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const items = useMemo(() => attachments.map((att) => {
    const name = getAttName(att);
    const ext = name.split('.').pop()?.toLowerCase() || '';
    // If we have a real filename (from file or name), use extension to detect.
    // Only fall back to "treat as image" for old data where name is a bare UUID (no extension).
    const hasRealName = (att.file?.name || att.name || '').includes('.');
    const isImage = hasRealName ? IMAGE_EXTS.has(ext) : !!att.url;
    return { att, isImage };
  }), [attachments]);

  if (!attachments || attachments.length === 0) return null;

  const count = items.length;
  const cols = count === 1 ? 1 : count === 2 ? 2 : 3;
  const px = 64;
  const remainder = cols > 1 ? count % cols : 0;
  // Number of empty spacers to push last-row items to the right
  const spacers = remainder > 0 ? cols - remainder : 0;

  return (
    <>
      <div
        className="grid gap-1.5 ml-auto"
        style={{ gridTemplateColumns: `repeat(${cols}, ${px}px)` }}
      >
        {items.map(({ att, isImage }, idx) => {
          // Insert empty spacers before the first item of the last row
          const isLastRowStart = remainder > 0 && idx === count - remainder;

          return (
            <>{/* Right-align last row: insert empty cells so items sit on the right */}
              {isLastRowStart && Array.from({ length: spacers }, (_, i) => (
                <div key={`spacer-${i}`} />
              ))}
              <div
                key={att.id}
                className="relative group"
                style={{ width: px, height: px }}
              >
                <div className="w-full h-full rounded-2xl overflow-hidden">
                  {isImage ? (
                    <button
                      onClick={() => setLightboxSrc(getAttSrc(att))}
                      className="w-full h-full cursor-pointer focus:outline-none"
                    >
                      <AttachmentImage
                        attachment={att}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ) : (
                    <FileChip attachment={att} onRemove={onRemove} />
                  )}
                </div>
                {onRemove && (
                  <button
                    onClick={(e) => { e.stopPropagation(); onRemove(att.id); }}
                    className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-black text-white flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-10"
                  >
                    ✕
                  </button>
                )}
              </div>
            </>
          );
        })}
      </div>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </>
  );
});

export default FileAttachmentGrid;
