import { memo } from 'react';
import { useTheme } from '../../context/ThemeContext';
import type { FileSystemNode } from '../../types/chat';

import FadeClip from '../common/FadeClip';
import FileIcon from '../common/FileIcon';
import FileTreeCreateInput from './FileTreeCreateInput';
import FileTreeRenameInput from './FileTreeRenameInput';
import ChevronDownWhite from '../../assets/chevron-down-white.svg';
import ChevronDownBlack from '../../assets/chevron-down.svg';
import MenuWhite from '../../assets/menu-white.svg';
import MenuBlack from '../../assets/menu-black.svg';
import type { AnchorRect } from './FileTreeRowMenu';

export interface CreatingState {
  type: 'file' | 'folder';
  parentPath: string;
}

interface FileTreeItemProps {
  node: FileSystemNode;
  depth?: number;
  activeFileId: string | null;
  onSelect: (node: FileSystemNode) => void;
  // Lifted expansion + selection so the parent can drive auto-expand on create.
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  selectedNodeId: string | null;
  onSelectNode: (node: FileSystemNode) => void;
  // Inline create-in-place (VS Code style).
  creating: CreatingState | null;
  createError: string | null;
  onSubmitCreate: (name: string) => void;
  onCancelCreate: () => void;
  // Inline rename + the row actions (kebab) menu.
  renamingNodeId: string | null;
  renameError: string | null;
  onOpenMenu: (node: FileSystemNode, anchor: AnchorRect) => void;
  onSubmitRename: (node: FileSystemNode, name: string) => void;
  onCancelRename: () => void;
}

const folderPathOf = (node: FileSystemNode): string =>
  node.id.startsWith('folder-') ? node.id.slice('folder-'.length) : '';

/**
 * Recursive tree node for the file explorer sidebar.
 * Folders expand/collapse on click; files trigger content loading via onSelect.
 */
const FileTreeItem = ({
  node,
  depth = 0,
  activeFileId,
  onSelect,
  expandedIds,
  onToggleExpand,
  selectedNodeId,
  onSelectNode,
  creating,
  createError,
  onSubmitCreate,
  onCancelCreate,
  renamingNodeId,
  renameError,
  onOpenMenu,
  onSubmitRename,
  onCancelRename,
}: FileTreeItemProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const isExpanded = expandedIds.has(node.id);
  const isRenaming = renamingNodeId === node.id;

  const handleClick = () => {
    if (isRenaming) return;
    onSelectNode(node);
    if (node.type === 'folder') {
      onToggleExpand(node.id);
    } else {
      onSelect(node);
    }
  };

  const chevronIcon = isDark ? ChevronDownWhite : ChevronDownBlack;
  const menuIcon = isDark ? MenuWhite : MenuBlack;
  const paddingLeft = `${depth * 12 + 18}px`;

  const activeBg = isDark ? 'bg-accent-dark-hover' : 'bg-accent';
  const hoverBg = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-hover';
  const isActive = selectedNodeId === node.id || activeFileId === node.id;

  // Inline create row belongs inside THIS folder when it's the create target.
  const createHere = node.type === 'folder' && creating && creating.parentPath === folderPathOf(node);

  const childProps = {
    activeFileId,
    onSelect,
    expandedIds,
    onToggleExpand,
    selectedNodeId,
    onSelectNode,
    creating,
    createError,
    onSubmitCreate,
    onCancelCreate,
    renamingNodeId,
    renameError,
    onOpenMenu,
    onSubmitRename,
    onCancelRename,
  };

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
        <div className="flex items-center overflow-hidden flex-1 min-w-0">
          <FileIcon
            name={node.name}
            isFolder={node.type === 'folder'}
            expanded={node.type === 'folder' && isExpanded}
            className="w-4 h-4 mr-2 shrink-0"
          />
          {isRenaming ? (
            <FileTreeRenameInput
              initialValue={node.name}
              onSubmit={(name) => onSubmitRename(node, name)}
              onCancel={onCancelRename}
            />
          ) : (
            <FadeClip className="flex-1 min-w-0">{node.name}</FadeClip>
          )}
        </div>

        {!isRenaming && (
          <div className="flex items-center gap-1 shrink-0 pl-1">
            <button
              onClick={(e) => {
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                onOpenMenu(node, { top: r.top, bottom: r.bottom, left: r.left, right: r.right });
              }}
              title="More actions"
              className="opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
            >
              <img src={menuIcon} alt="More" className="w-4 h-4" />
            </button>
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
        )}
      </div>

      {isRenaming && renameError && (
        <div className="text-[11px] text-red-500 mx-3 pb-1" style={{ paddingLeft }}>
          {renameError}
        </div>
      )}

      {node.type === 'folder' && isExpanded && (
        <div>
          {createHere && (
            <FileTreeCreateInput
              type={creating!.type}
              depth={depth + 1}
              error={createError}
              onSubmit={onSubmitCreate}
              onCancel={onCancelCreate}
            />
          )}
          {node.children && node.children.map((child) => (
            <FileTreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              {...childProps}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default memo(FileTreeItem);
