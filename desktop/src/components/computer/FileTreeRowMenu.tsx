import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { FileSystemNode } from '../../types/chat';

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface FileTreeRowMenuProps {
  node: FileSystemNode;
  anchor: AnchorRect;
  isEditableFile: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDownload: () => void;
  onRename: () => void;
  onDelete: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
}

const MENU_WIDTH = 176; // w-44

/**
 * Per-row actions menu (kebab). Folders get New File / New Folder / Rename;
 * files get Edit (editable only) / Download / Rename. Both get Delete (danger).
 * Portaled to <body> and fixed-positioned so the scrollable tree can't clip it.
 */
const FileTreeRowMenu = ({
  node, anchor, isEditableFile,
  onClose, onEdit, onDownload, onRename, onDelete, onNewFile, onNewFolder,
}: FileTreeRowMenuProps) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: anchor.bottom + 4,
    left: Math.max(8, anchor.right - MENU_WIDTH),
  });

  // Flip up if it would overflow the viewport bottom; clamp horizontally.
  useLayoutEffect(() => {
    const h = panelRef.current?.offsetHeight ?? 0;
    let top = anchor.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, anchor.top - h - 4);
    const left = Math.max(8, Math.min(anchor.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    setPos({ top, left });
  }, [anchor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isFolder = node.type === 'folder';
  const itemClass = 'w-full px-2 py-1.5 rounded-lg text-left transition-colors text-xs font-family-satoshi cursor-pointer text-[#3D3D3A] dark:text-white hover:bg-accent-tint dark:hover:bg-accent-dark-tint';
  const deleteClass = 'w-full px-2 py-1.5 rounded-lg text-left transition-colors text-xs font-family-satoshi cursor-pointer text-[#3D3D3A]/70 dark:text-white/60 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/10';

  const run = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); onClose(); fn(); };

  return createPortal(
    <>
      <div className="fixed inset-0 z-60" onClick={onClose} />
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-61 flex flex-col rounded-xl py-1.5 px-1.5 shadow-lg border-[0.5px] bg-white dark:bg-dark-input border-light-sidebar-stroke/10 dark:border-dark-sidebar-stroke/10"
        style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
      >
        {isFolder ? (
          <>
            <button className={itemClass} onClick={run(onNewFile)}>New File</button>
            <button className={itemClass} onClick={run(onNewFolder)}>New Folder</button>
            <button className={itemClass} onClick={run(onRename)}>Rename</button>
          </>
        ) : (
          <>
            {isEditableFile && <button className={itemClass} onClick={run(onEdit)}>Edit</button>}
            <button className={itemClass} onClick={run(onDownload)}>Download</button>
            <button className={itemClass} onClick={run(onRename)}>Rename</button>
          </>
        )}
        <div className="my-1 h-px shrink-0 bg-light-sidebar-stroke/15 dark:bg-dark-sidebar-stroke/40" />
        <button className={deleteClass} onClick={run(onDelete)}>Delete</button>
      </div>
    </>,
    document.body,
  );
};

export default FileTreeRowMenu;
