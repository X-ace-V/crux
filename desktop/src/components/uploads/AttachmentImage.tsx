/**
 * Renders an attachment image with graceful error handling.
 * Shows a broken-image placeholder when the source is unavailable (e.g. expired sandbox files).
 * Failed IDs are tracked at module level so a bad image never retries, even across re-renders.
 */

import { useState, useMemo, memo} from 'react';
import type { Attachment } from '../../types/chat';

interface AttachmentImageProps {
  attachment: Attachment;
  onClick?: () => void;
  className?: string;
}

const failedIds = new Set<string>();
const AttachmentImage = ({ attachment, onClick, className = '' }: AttachmentImageProps) => {
  const [failed, setFailed] = useState(() => failedIds.has(attachment.id));

  const src = useMemo(() => {
    if (failed) return '';
    return attachment.file ? URL.createObjectURL(attachment.file) : attachment.url || '';
  }, [attachment.file, attachment.url, failed]);

  const alt = attachment.file?.name || attachment.name || attachment.id;

  if (failed) {
    return (
      <div
        onClick={onClick}
        className={`flex items-center justify-center bg-[#2a2a2a] ${className}`}
        title={`Image unavailable: ${alt}`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#666" strokeWidth="1.5" strokeLinecap="round">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M3 16l5-5 4 4 4-4 5 5" />
          <line x1="4" y1="4" x2="20" y2="20" />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      crossOrigin={attachment.url ? 'use-credentials' : undefined}
      className={className}
      onClick={onClick}
      onError={() => {
        failedIds.add(attachment.id);
        setFailed(true);
      }}
    />
  );
};

export default memo(AttachmentImage);
