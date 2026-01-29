import FileChip from './FileChip';
import type { Attachment } from '../../types/chat';

interface FileAttachmentRowProps {
  attachments: Attachment[];
  onRemove?: (id: string) => void;
}

const FileAttachmentRow = ({ attachments, onRemove }: FileAttachmentRowProps) => {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className="flex gap-3 overflow-x-auto w-full pb-2 pt-3 px-4 code-scrollbar">
      {attachments.map((att) => (
        <div key={att.id} className="shrink-0">
          <FileChip
            attachment={att}
            onRemove={onRemove}
          />
        </div>
      ))}
    </div>
  );
};

export default FileAttachmentRow;