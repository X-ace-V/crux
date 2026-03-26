import { memo, useState, useMemo } from 'react';
import FileChip from './FileChip';
import ImageLightbox from './ImageLightbox';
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
    // If the attachment has a URL but no file, treat it as an image
    // (backend only stores image IDs in the images column)
    const isImage = IMAGE_EXTS.has(ext) || (!att.file && !!att.url);
    return { att, isImage };
  }), [attachments]);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div className="grid grid-cols-4 gap-2 w-fit my-2">
        {items.map(({ att, isImage }) =>
          isImage ? (
            <div key={att.id} className="relative group">
              <button
                onClick={() => setLightboxSrc(getAttSrc(att))}
                className="w-12 h-12 rounded-xl overflow-hidden cursor-pointer focus:outline-none"
              >
                <img
                  src={getAttSrc(att)}
                  alt={getAttName(att)}
                  crossOrigin={att.url ? 'use-credentials' : undefined}
                  className="w-full h-full object-cover"
                />
              </button>
              {onRemove && (
                <button
                  onClick={(e) => { e.stopPropagation(); onRemove(att.id); }}
                  className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black text-white flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          ) : (
            <FileChip key={att.id} attachment={att} onRemove={onRemove} />
          ),
        )}
      </div>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </>
  );
});

export default FileAttachmentGrid;
