import { useState, useMemo } from 'react';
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

interface FileAttachmentRowProps {
  attachments: Attachment[];
  onRemove?: (id: string) => void;
}

const FileAttachmentRow = ({ attachments, onRemove }: FileAttachmentRowProps) => {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const items = useMemo(() => attachments.map((att) => {
    const name = getAttName(att);
    const ext = name.split('.').pop()?.toLowerCase() || '';
    const isImage = IMAGE_EXTS.has(ext) || (!att.file && !!att.url);
    return { att, isImage };
  }), [attachments]);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div className="flex gap-3 overflow-x-auto w-full pb-1 pt-3 px-4 code-scrollbar">
        {items.map(({ att, isImage }) => (
          <div key={att.id} className="shrink-0">
            {isImage ? (
              <div className="relative group">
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
              <FileChip attachment={att} onRemove={onRemove} />
            )}
          </div>
        ))}
      </div>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </>
  );
};

export default FileAttachmentRow;
