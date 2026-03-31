import { useMemo } from 'react';
import type { Attachment } from '../../types/chat';

interface FileChipProps {
  attachment: Attachment;
  onRemove?: (id: string) => void;
}

const FileChip = ({ attachment, onRemove }: FileChipProps) => {
  const displayName = attachment.file?.name || attachment.name || attachment.id;

  const extension = useMemo(() => {
    const ext = displayName.split('.').pop() || '';
    return ext.toUpperCase().substring(0, 4); // Max 4 chars to fit nice
  }, [displayName]);

  const bgColor = useMemo(() => {
    const ext = extension.toLowerCase();

    // PDF
    if (ext === 'pdf') return '#FF5C5C';

    // Images
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext)) {
      return '#5C5CFF';
    }

    // Video
    if (['mp4', 'webm', 'mov', 'mpeg', 'avi'].includes(ext)) {
      return '#8B5CF6';
    }

    // Audio
    if (['mp3', 'wav'].includes(ext)) {
      return '#F59E0B';
    }

    // Code
    if (['js', 'ts', 'py', 'tsx', 'jsx', 'html', 'css', 'json', 'java', 'c', 'cpp', 'rs', 'go'].includes(ext)) {
      return '#FF5C77';
    }

    // Others
    return '#5CFF5C';
  }, [extension]);

  return (
    <div className="relative group w-full h-full">
      <div
        className="
          w-full h-full rounded-2xl flex items-center justify-center
          text-white font-bold text-sm tracking-wide shadow-xs
          transition-transform select-none
        "
        style={{ backgroundColor: bgColor }}
        title={displayName}
      >
        {extension}
      </div>

      {/* Optional Remove Button (only appears if onRemove is provided) */}
      {onRemove && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove(attachment.id);
          }}
          className="
            absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black text-white
            flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100
            transition-opacity cursor-pointer
          "
        >
          ✕
        </button>
      )}
    </div>
  );
};

export default FileChip;
