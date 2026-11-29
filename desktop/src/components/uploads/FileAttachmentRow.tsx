/** Horizontal scrollable row of attachment thumbnails — used in the input area for pending uploads. */

import { useState, useMemo, memo} from 'react';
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
      <div className="flex gap-2 overflow-x-auto w-full pb-1 pt-3 px-4 code-scrollbar">
        {items.map(({ att, isImage }) => (
          <div key={att.id} className={`relative group shrink-0 w-12 h-12 ${att.error ? 'ring-2 ring-red-500 opacity-60' : ''} ${att.uploading ? 'opacity-50 animate-pulse' : ''}`}>
            <div className="w-full h-full rounded-xl overflow-hidden">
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
                <FileChip attachment={att} />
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
        ))}
      </div>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </>
  );
};

export default memo(FileAttachmentRow);
