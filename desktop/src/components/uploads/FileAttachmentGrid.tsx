import { memo } from 'react';
import FileChip from './FileChip';
import type { Attachment } from '../../types/chat';

interface FileAttachmentGridProps {
  attachments: Attachment[];
  onRemove?: (id: string) => void;
}

const FileAttachmentGrid = memo(({ attachments, onRemove }: FileAttachmentGridProps) => {
  if (!attachments || attachments.length === 0) return null;

  return (
    // "w-fit" ensures the grid doesn't stretch empty space
    // "grid-cols-4" enforces the max 4 per line rule
    <div className="grid grid-cols-4 gap-2 w-fit my-2">
      {attachments.map((att) => (
        <FileChip
          key={att.id}
          attachment={att}
          onRemove={onRemove}
        />
      ))}
    </div>
  );
});

export default FileAttachmentGrid;