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
    const isImage = IMAGE_EXTS.has(ext) || (!att.file && !!att.url);
    return { att, isImage };
  }), [attachments]);

  if (!attachments || attachments.length === 0) return null;

  const count = items.length;
  const cols = count === 1 ? 1 : count === 2 ? 2 : 3;
  const px = count === 1 ? 112 : count <= 4 ? 80 : 64;
  const remainder = cols > 1 ? count % cols : 0;

  return (
    <>
      <div
        className="grid gap-1.5 ml-auto"
        style={{ gridTemplateColumns: `repeat(${cols}, ${px}px)` }}
      >
        {items.map(({ att, isImage }, idx) => {
          // Determine if this item is in the last (incomplete) row
          const isLastRow = remainder > 0 && idx >= count - remainder;
          // Last row: 1 item → span all cols, 2 items → first stays 1, last spans 2
          let colSpan = 1;
          if (isLastRow && remainder === 1) {
            colSpan = cols;
          } else if (isLastRow && remainder === 2) {
            // last item of the two gets the extra column
            colSpan = idx === count - 1 ? 2 : 1;
          }

          return (
            <div
              key={att.id}
              className="relative group rounded-2xl overflow-hidden"
              style={{
                height: px,
                gridColumn: colSpan > 1 ? `span ${colSpan}` : undefined,
              }}
            >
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
              {onRemove && (
                <button
                  onClick={(e) => { e.stopPropagation(); onRemove(att.id); }}
                  className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-black text-white flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-10"
                >
                  ✕
                </button>
              )}
            </div>
          );
        })}
      </div>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </>
  );
});

export default FileAttachmentGrid;
