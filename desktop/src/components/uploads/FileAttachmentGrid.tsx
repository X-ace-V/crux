import { memo, useState, useMemo } from 'react';
import FileChip from './FileChip';
import ImageLightbox from './ImageLightbox';
import type { Attachment } from '../../types/chat';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);

interface FileAttachmentGridProps {
  attachments: Attachment[];
  onRemove?: (id: string) => void;
}

const FileAttachmentGrid = memo(({ attachments, onRemove }: FileAttachmentGridProps) => {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const items = useMemo(() => attachments.map((att) => {
    const ext = att.file.name.split('.').pop()?.toLowerCase() || '';
    return { att, isImage: IMAGE_EXTS.has(ext) };
  }), [attachments]);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div className="grid grid-cols-4 gap-2 w-fit my-2">
        {items.map(({ att, isImage }) =>
          isImage ? (
            <div key={att.id} className="relative group">
              <button
                onClick={() => setLightboxSrc(URL.createObjectURL(att.file))}
                className="w-12 h-12 rounded-xl overflow-hidden cursor-pointer focus:outline-none"
              >
                <img
                  src={URL.createObjectURL(att.file)}
                  alt={att.file.name}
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
