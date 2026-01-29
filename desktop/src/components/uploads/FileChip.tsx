import { useMemo } from 'react';
import type { Attachment } from '../../types/chat';

interface FileChipProps {
  attachment: Attachment;
  onRemove?: (id: string) => void;
}

const FileChip = ({ attachment, onRemove }: FileChipProps) => {
  const extension = useMemo(() => {
    const name = attachment.file.name;
    const ext = name.split('.').pop() || '';
    return ext.toUpperCase().substring(0, 4); // Max 4 chars to fit nice
  }, [attachment.file.name]);

  const bgColor = useMemo(() => {
    const ext = extension.toLowerCase();
    
    // PDF
    if (ext === 'pdf') return '#FF5C5C';
    
    // Images
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext)) {
      return '#5C5CFF';
    }
    
    // Code
    if (['js', 'ts', 'py', 'tsx', 'jsx', 'html', 'css', 'json', 'java', 'c', 'cpp', 'rs', 'go'].includes(ext)) {
      return '#FF5C77';
    }

    // Others
    return '#5CFF5C';
  }, [extension]);

  return (
    <div className="relative group">
      <div 
        className="
          w-12 h-12 rounded-xl flex items-center justify-center 
          text-white font-bold text-sm tracking-wide shadow-xs
          transition-transform hover:scale-105 select-none
        "
        style={{ backgroundColor: bgColor }}
        title={attachment.file.name}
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