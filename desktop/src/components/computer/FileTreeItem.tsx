import { useState, memo} from 'react';
import { useTheme } from '../../context/ThemeContext';
import type { FileSystemNode } from '../../types/chat';

import FolderIcon from '../../assets/folder.svg'; 
import CodeWhite from '../../assets/code-white.svg'; 
import CodeBlack from '../../assets/code-black.svg'; 
import ImageIcon from '../../assets/image.svg'; 
import PdfIcon from '../../assets/pdf.svg'; 
import FileIcon from '../../assets/file.svg'; 
import ChevronDownWhite from '../../assets/chevron-down-white.svg';
import ChevronDownBlack from '../../assets/chevron-down.svg';

export const getFileIcon = (node: FileSystemNode, isDark: boolean) => {
    if (node.type === 'folder') return FolderIcon;
    if (node.fileType === 'code') return isDark ? CodeWhite : CodeBlack;
    if (node.fileType === 'image') return ImageIcon;
    if (node.fileType === 'pdf') return PdfIcon;
    return FileIcon;
};

interface FileTreeItemProps {
  node: FileSystemNode;
  depth?: number;
  activeFileId: string | null;
  onSelect: (node: FileSystemNode) => void;
}

/**
 * Recursive tree node for the file explorer sidebar.
 * Folders expand/collapse on click; files trigger content loading via onSelect.
 */
const FileTreeItem = ({
  node, 
  depth = 0, 
  activeFileId, 
  onSelect 
}: FileTreeItemProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const handleClick = () => {
    if (node.type === 'folder') {
      setIsExpanded(!isExpanded);
    } else {
      onSelect(node);
    }
  };

  const icon = getFileIcon(node, isDark);
  const chevronIcon = isDark ? ChevronDownWhite : ChevronDownBlack;
  const paddingLeft = `${depth * 12 + 18}px`;

  const activeBg = isDark ? 'bg-accent-dark-hover' : 'bg-accent';
  const hoverBg = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-hover';
  const isActive = activeFileId === node.id;

  return (
    <div>
      <div 
        onClick={handleClick}
        className={`
          group flex items-center justify-between py-1.5 cursor-pointer select-none mb-1
          text-sm transition-colors duration-150 mx-3 rounded-lg pr-2
          text-light-text-primary dark:text-[#CCCCCC]
          ${isActive ? activeBg : 'bg-transparent'}
          ${!isActive && hoverBg}
        `}
        style={{ paddingLeft }}
      >
        <div className="flex items-center overflow-hidden">
          <img src={icon} alt="file" className="w-4 h-4 mr-2 opacity-70 shrink-0" />
          <span className="truncate">{node.name}</span>
        </div>

        {node.type === 'folder' && (
          <img 
            src={chevronIcon} 
            alt="Toggle" 
            className={`
              w-3 h-3 opacity-0 group-hover:opacity-100 transition-all duration-200
              ${isExpanded ? 'rotate-180' : 'rotate-0'}
            `}
          />
        )}
      </div>
      
      {node.type === 'folder' && isExpanded && node.children && (
        <div>
          {node.children.map((child) => (
            <FileTreeItem 
              key={child.id} 
              node={child} 
              depth={depth + 1} 
              activeFileId={activeFileId}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default memo(FileTreeItem);