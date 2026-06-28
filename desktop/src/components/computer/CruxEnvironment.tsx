import { useState, useEffect, useMemo, useRef, memo} from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useProjectFiles } from '../../hooks/useProjectFiles';
import type { FileSystemNode, FileEntry } from '../../types/chat';
import FileTreeItem from './FileTreeItem';
import FadeClip from '../common/FadeClip';
import FileIcon from '../common/FileIcon';
import CodeViewer from './viewers/CodeViewer';
import ImageViewer from './viewers/ImageViewer';
import PdfViewer from './viewers/PdfViewer';
import HtmlViewer from './viewers/HtmlViewer';
import MarkdownViewer from './viewers/MarkdownViewer';
import FileExplorerIcon from '../../assets/file-explorer.svg';
import SleepingCat from '../../assets/sleeping-cat-gray.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import ClosedEyeWhite from '../../assets/closed-eye-white.svg';
import OpenEyeBlack from '../../assets/open-eye.svg';
import ClosedEyeBlack from '../../assets/closed-eye.svg';
import useIsMobile from '../../hooks/useIsMobile';
import OpenInOfficePill, { detectOfficeVariant } from '../common/OpenInOfficePill';
import CopyButton from '../common/CopyButton';
import ZipIcon from '../../assets/file-icons/zip.svg';
import AddFileWhite from '../../assets/add-file-white.svg';
import AddFileBlack from '../../assets/add-file-black.svg';
import AddFolderWhite from '../../assets/add-folder-white.svg';
import AddFolderBlack from '../../assets/add-folder-black.svg';
import FileTreeCreateInput from './FileTreeCreateInput';
import type { CreatingState } from './FileTreeItem';
import FileTreeRowMenu, { type AnchorRect } from './FileTreeRowMenu';
import { fetchFileNativePath, saveFileContent, downloadSessionFile, downloadSessionZip, createSessionFile, createSessionFolder, renameSessionEntry, deleteSessionEntry } from '../../api/workspaceApi';

const getLanguageFromFilename = (filename: string) => {
  const ext = filename.split('.').pop()?.toLowerCase();

  switch (ext) {
    case 'py': return 'python';
    case 'js': return 'javascript';
    case 'jsx': return 'jsx';
    case 'ts': return 'typescript';
    case 'tsx': return 'tsx';
    case 'rs': return 'rust';
    case 'go': return 'go';
    case 'c': return 'c';
    case 'cpp': return 'cpp';
    case 'java': return 'java';
    case 'html': return 'html';
    case 'css': return 'css';
    case 'json': return 'json';
    case 'md': return 'markdown';
    case 'sql': return 'sql';
    case 'sh': return 'bash';
    case 'yml':
    case 'yaml': return 'yaml';
    default: return 'text';
  }
};

const humanSize = (bytes?: number): string => {
  if (!bytes) return '';
  const MB = 1024 * 1024;
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const determineFileType = (filename: string): FileSystemNode['fileType'] => {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp'].includes(ext)) return 'image';
  if (['pdf'].includes(ext)) return 'pdf';
  if (['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt'].includes(ext)) return 'office';
  if (['md'].includes(ext)) return 'code';
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'json', 'html', 'css', 'sql', 'sh', 'yaml', 'yml'].includes(ext)) return 'code';
  return 'text';
};

/**
 * IDE-like file explorer and viewer panel. Builds a navigable file tree from
 * flat API data and renders format-specific viewers (code, images, PDFs,
 * Markdown, HTML) with preview toggle. Adapts between mobile (single-panel
 * swap) and desktop (side-by-side split) layouts.
 */
// Explorer UI (expanded folders + selected row) persisted per session so
// switching chats and returning keeps the tree exactly as you left it.
const treeUiBySession = new Map<string, { expanded: string[]; selected: string | null }>();

const CruxEnvironment = () => {
  const { theme } = useTheme();
  const { sessionId, folderPath, folderName, runtime } = useWorkspace();
  const {
    files,
    activeFile,
    isLoading,
    isLoadingFile,
    truncated,
    loadFileContent,
    setActiveFile,
    refreshFiles,
  } = useProjectFiles();

  // previewToggle holds the user's explicit source/preview choice for ONE file
  // (keyed by id). null = no override, use the per-type default. Deriving the
  // mode during render — instead of an effect — avoids a one-frame flash of raw
  // markdown before it flips to preview.
  const [previewToggle, setPreviewToggle] = useState<{ id: string; value: boolean } | null>(null);
  const [mobileViewerOpen, setMobileViewerOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  // Explorer tree: lifted expansion + selection, and inline create state.
  // Seeded from the per-session store so a remount restores the tree.
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(treeUiBySession.get(sessionId ?? '')?.expanded ?? []),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => treeUiBySession.get(sessionId ?? '')?.selected ?? null,
  );
  const [creating, setCreating] = useState<CreatingState | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [rowMenu, setRowMenu] = useState<{ node: FileSystemNode; anchor: AnchorRect } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileSystemNode | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // A just-created file we want to open straight into the editor (focused).
  const autoEditPathRef = useRef<string | null>(null);
  // Marks which session the current expandedIds/selectedNodeId belong to, so the
  // save effect never writes one session's tree state under another's id.
  const uiSessionRef = useRef<string | null>(sessionId ?? null);
  const isMobile = useIsMobile();

  const isDark = theme === 'dark';
  const isFolderMode = !!folderPath;

  // Markdown opens in rendered preview by default — raw source can't keep tables
  // aligned in this narrow panel, and the preview fits the width. The user's
  // toggle wins, but only while viewing the same file it was set on.
  const isMarkdown = activeFile?.name.endsWith('.md') ?? false;
  const isHtml = activeFile?.name.endsWith('.html') ?? false;
  const isPreviewMode =
    previewToggle && previewToggle.id === activeFile?.id ? previewToggle.value : isMarkdown;

  // Reset edit mode when switching files — EXCEPT for a file we just created,
  // which opens straight into the editor (focused) so the user can type at once.
  useEffect(() => {
    if (autoEditPathRef.current && activeFile?.id === `file-${autoEditPathRef.current}`) {
      autoEditPathRef.current = null;
      setDraftContent(activeFile.content || '');
      setIsEditing(true);
    } else {
      setIsEditing(false);
      setDraftContent('');
    }
  }, [activeFile?.id]);

  // On session switch, restore this session's saved tree UI (expansion +
  // selection) so it persists across tab switches; clear only the transient
  // in-progress bits (create/rename/menus) which don't carry over.
  useEffect(() => {
    const saved = sessionId ? treeUiBySession.get(sessionId) : undefined;
    setExpandedIds(new Set(saved?.expanded ?? []));
    setSelectedNodeId(saved?.selected ?? null);
    uiSessionRef.current = sessionId ?? null;
    setCreating(null);
    setCreateError(null);
    setRenamingNodeId(null);
    setRenameError(null);
    setRowMenu(null);
    setDeleteTarget(null);
  }, [sessionId]);

  // Persist expansion + selection for the session they belong to. Guarded by
  // uiSessionRef so the stale state present on the switch render isn't written
  // under the new session's id.
  useEffect(() => {
    if (!uiSessionRef.current) return;
    treeUiBySession.set(uiSessionRef.current, {
      expanded: [...expandedIds],
      selected: selectedNodeId,
    });
  }, [expandedIds, selectedNodeId]);

  // Convert flat FileEntry[] to nested FileSystemNode tree
  const fileTree = useMemo(() => {
    if (!files || files.length === 0) return [];

    const root: FileSystemNode[] = [];

    // Sort: directories first, then alphabetical
    const sorted = [...files].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.path.localeCompare(b.path);
    });

    sorted.forEach((entry: FileEntry) => {
      const parts = entry.path.split('/');
      let currentLevel = root;

      parts.forEach((part, index) => {
        const isLast = index === parts.length - 1;

        let node = currentLevel.find(n => n.name === part);

        if (!node) {
          const isDir = isLast ? entry.isDirectory : true;
          const newNode: FileSystemNode = {
            id: isDir ? `folder-${entry.path.split('/').slice(0, index + 1).join('/')}` : `file-${entry.path}`,
            name: part,
            type: isDir ? 'folder' : 'file',
            fileType: isDir ? undefined : determineFileType(part),
            children: isDir ? [] : undefined,
            content: '',
          };

          currentLevel.push(newNode);
          node = newNode;
        }

        if (node.type === 'folder' && node.children) {
          currentLevel = node.children;
        }
      });
    });

    return root;
  }, [files]);

  const handleNodeSelect = (node: FileSystemNode) => {
    if (node.type === 'file' && node.id.startsWith('file-')) {
      const filePath = node.id.replace('file-', '');
      loadFileContent(filePath);
      if (isMobile) {
        setMobileViewerOpen(true);
      }
    }
  };

  const handleMobileCloseViewer = () => {
    setMobileViewerOpen(false);
  };

  const colors = {
    topStrip: isDark ? 'bg-[#141414]' : 'bg-[#FAF9F5]',
    explorerBg: isDark ? 'bg-[#181818]' : 'bg-[#F3F3F3]',
    sidebarBg: isDark ? 'bg-[#181818]' : 'bg-[#F3F3F3]',
    mainAreaBg: isDark ? 'bg-[#212121]' : 'bg-[#FFFFFF]',
    bottomStrip: isDark ? 'bg-[#181818]' : 'bg-[#F3F3F3]',
    borderColor: isDark ? 'border-[#3E3939]/20' : 'border-[#C0B6B6]/20',
    textColor: isDark ? 'text-white' : 'text-black',
  };

  const addFileIcon = isDark ? AddFileWhite : AddFileBlack;
  const addFolderIcon = isDark ? AddFolderWhite : AddFolderBlack;

  const getEyeIcon = () => {
    if (isPreviewMode) {
      return isDark ? OpenEyeWhite : OpenEyeBlack;
    }
    return isDark ? ClosedEyeWhite : ClosedEyeBlack;
  };

  const canPreview = isMarkdown || isHtml;

  // Copy button only for text-readable files. Office (Excel/PowerPoint/Word),
  // PDFs, images, and unknown formats hold binary or rendered content that
  // can't be meaningfully copied as plain text — hide the button there.
  const canCopy =
    !!activeFile &&
    !activeFile.tooLarge &&
    (activeFile.fileType === 'code' || activeFile.fileType === 'text') &&
    typeof activeFile.content === 'string';

  const hasFiles = files.length > 0;
  const fileCount = files.filter(f => !f.isDirectory).length;

  const headerTitle = isFolderMode && folderName ? folderName : 'CRUX Environment';

  // For text-previewable files that ALSO have a native office app (CSV → Excel),
  // surface the "Open in Excel" pill inline alongside the copy/download icons
  // so users can keep browsing the data here AND jump to the native app when
  // they want filters / formulas. Pure office files (xlsx/docx/pptx) keep
  // their existing in-place pill inside the "no preview" placeholder — gated
  // by `fileType !== 'office'`.
  const inlineOfficeVariant = activeFile && activeFile.fileType !== 'office'
    ? detectOfficeVariant(activeFile.name)
    : null;
  const inlineOfficeRelPath = activeFile?.id.startsWith('file-') ? activeFile.id.slice(5) : null;

  const renderInlineOfficePill = () => {
    if (!inlineOfficeVariant) return null;
    return (
      <OpenInOfficePill
        absolutePath={null}
        variant={inlineOfficeVariant}
        size="sm"
        downloadMode={runtime === 'cloud'}
        onDownload={() => { if (sessionId && inlineOfficeRelPath) return downloadSessionFile(sessionId, inlineOfficeRelPath); }}
        onBeforeOpen={async () => {
          if (!sessionId || !inlineOfficeRelPath) return null;
          const { absolutePath } = await fetchFileNativePath(sessionId, inlineOfficeRelPath);
          return absolutePath;
        }}
      />
    );
  };

  // Editing is allowed only for in-app text-readable files (code/text). Binary
  // formats (image/pdf/office) have no text representation to edit.
  const isEditable = canCopy;
  const editRelPath = activeFile?.id.startsWith('file-') ? activeFile.id.slice(5) : null;

  const handleStartEdit = () => {
    if (!activeFile) return;
    setDraftContent(activeFile.content || '');
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setDraftContent('');
  };

  const handleSaveEdit = async () => {
    if (!sessionId || !editRelPath || !activeFile) return;
    setIsSaving(true);
    try {
      await saveFileContent(sessionId, editRelPath, draftContent);
      setActiveFile({ ...activeFile, content: draftContent });
      setIsEditing(false);
      setDraftContent('');
    } catch (err) {
      console.error('[CruxEnvironment] Failed to save file:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Cloud only: zip the whole workspace (everything the agent created on the
  // cloud device) and download it so the user has a local copy.
  const handleDownloadZip = async () => {
    if (!sessionId || isZipping) return;
    setIsZipping(true);
    try {
      await downloadSessionZip(sessionId);
    } catch (err) {
      console.error('[CruxEnvironment] Failed to download workspace zip:', err);
    } finally {
      setIsZipping(false);
    }
  };

  // ── Explorer tree: expansion, selection, and create-in-place ──
  const handleToggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleSelectNode = (node: FileSystemNode) => {
    setSelectedNodeId(node.id);
  };

  // Where a new file/folder lands, from the current selection (VS Code rule):
  // selected folder → inside it; selected file → its parent; nothing → root.
  const targetDir = (): string => {
    if (!selectedNodeId) return '';
    if (selectedNodeId.startsWith('folder-')) return selectedNodeId.slice('folder-'.length);
    if (selectedNodeId.startsWith('file-')) {
      return selectedNodeId.slice('file-'.length).split('/').slice(0, -1).join('/');
    }
    return '';
  };

  const beginCreate = (type: 'file' | 'folder', parentPathOverride?: string) => {
    const parentPath = parentPathOverride !== undefined ? parentPathOverride : targetDir();
    setCreateError(null);
    setCreating({ type, parentPath });
    // Open the target folder so the inline input is visible.
    if (parentPath) setExpandedIds((prev) => new Set(prev).add(`folder-${parentPath}`));
  };

  const handleCancelCreate = () => {
    setCreating(null);
    setCreateError(null);
  };

  const handleSubmitCreate = async (rawName: string) => {
    if (!creating || !sessionId) return;
    const name = rawName.trim().replace(/^[/\\]+|[/\\]+$/g, '');
    if (!name) { handleCancelCreate(); return; }
    const fullPath = creating.parentPath ? `${creating.parentPath}/${name}` : name;
    const isFolder = creating.type === 'folder';
    const leaf = fullPath.split('/').pop() || fullPath;

    // Only text/code files can be created here — binary types (pdf/office/image)
    // have no in-app editor, and an empty/invalid one crashes their viewer.
    if (!isFolder) {
      const ft = determineFileType(leaf);
      if (ft !== 'code' && ft !== 'text') {
        setCreateError('Only text and code files can be created here');
        return;
      }
    }

    setCreateError(null);
    try {
      if (isFolder) await createSessionFolder(sessionId, fullPath);
      else await createSessionFile(sessionId, fullPath);
      await refreshFiles();
      setCreating(null);
      if (isFolder) {
        setSelectedNodeId(`folder-${fullPath}`);
        setExpandedIds((prev) => new Set(prev).add(`folder-${fullPath}`));
      } else {
        // Open the brand-new file straight into the editor, focused.
        setSelectedNodeId(`file-${fullPath}`);
        autoEditPathRef.current = fullPath;
        setActiveFile({ id: `file-${fullPath}`, name: leaf, type: 'file', fileType: determineFileType(leaf), content: '' });
      }
    } catch (err: any) {
      setCreateError(err?.response?.data?.error || 'Could not create');
    }
  };

  // Click the empty area of the Explorer → deselect, so the next create targets
  // the project root (matches VS Code).
  const handleTreeBackgroundClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) setSelectedNodeId(null);
  };

  const handleBeginRename = (node: FileSystemNode) => {
    setRenameError(null);
    setRenamingNodeId(node.id);
  };

  const handleCancelRename = () => {
    setRenamingNodeId(null);
    setRenameError(null);
  };

  const handleSubmitRename = async (node: FileSystemNode, rawName: string) => {
    if (!sessionId) return;
    const newName = rawName.trim();
    const oldRel = node.id.startsWith('folder-') ? node.id.slice('folder-'.length) : node.id.slice('file-'.length);
    if (!newName || newName === node.name) { handleCancelRename(); return; }
    if (/[\\/]/.test(newName)) { setRenameError('Name cannot contain slashes'); return; }

    // File-type rules: an editable file may change its type only to ANOTHER
    // editable type; a binary file (pdf/office/image) may be renamed but must
    // keep its extension (changing it could yield an uneditable/crashing file).
    if (node.type === 'file') {
      const oldType = determineFileType(node.name);
      const newType = determineFileType(newName);
      const oldEditable = oldType === 'code' || oldType === 'text';
      if (oldEditable) {
        if (newType !== 'code' && newType !== 'text') {
          setRenameError('Can only rename to a text or code file');
          return;
        }
      } else {
        const oldExt = node.name.split('.').pop()?.toLowerCase() || '';
        const newExt = newName.split('.').pop()?.toLowerCase() || '';
        if (oldExt !== newExt) {
          setRenameError("You can rename this file but not change its type");
          return;
        }
      }
    }

    const parentDir = oldRel.split('/').slice(0, -1).join('/');
    const newRel = parentDir ? `${parentDir}/${newName}` : newName;
    setRenameError(null);
    try {
      await renameSessionEntry(sessionId, oldRel, newRel);
      await refreshFiles();
      setRenamingNodeId(null);
      const newId = node.type === 'folder' ? `folder-${newRel}` : `file-${newRel}`;
      setSelectedNodeId(newId);
      if (node.type === 'folder') {
        setExpandedIds((prev) => {
          if (!prev.has(node.id)) return prev;
          const next = new Set(prev);
          next.delete(node.id);
          next.add(newId);
          return next;
        });
      } else if (activeFile?.id === node.id) {
        // The open file was renamed — reload it under the new path.
        loadFileContent(newRel);
      }
    } catch (err: any) {
      setRenameError(err?.response?.data?.error || 'Could not rename');
    }
  };

  // ── Row actions menu (kebab) ──
  const handleOpenMenu = (node: FileSystemNode, anchor: AnchorRect) => {
    setRowMenu({ node, anchor });
  };

  // Edit from the menu: open the file (loading its content) straight into the
  // editor. If it's already open, just flip into edit mode.
  const handleEditFromMenu = (node: FileSystemNode) => {
    const rel = node.id.slice('file-'.length);
    setSelectedNodeId(node.id);
    if (activeFile?.id === node.id) {
      handleStartEdit();
    } else {
      autoEditPathRef.current = rel;
      loadFileContent(rel);
    }
  };

  const handleDownloadNode = (node: FileSystemNode) => {
    if (!sessionId) return;
    const rel = node.id.slice('file-'.length);
    downloadSessionFile(sessionId, rel).catch((err) => console.error('[CruxEnvironment] download failed:', err));
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !sessionId) return;
    setIsDeleting(true);
    const isFolder = deleteTarget.type === 'folder';
    const rel = isFolder ? deleteTarget.id.slice('folder-'.length) : deleteTarget.id.slice('file-'.length);
    try {
      await deleteSessionEntry(sessionId, rel);
      await refreshFiles();
      // Clear the viewer if the open file was deleted (or lived inside a deleted folder).
      if (activeFile && (activeFile.id === deleteTarget.id || activeFile.id.startsWith(`file-${rel}/`))) {
        setActiveFile(null);
        setIsEditing(false);
        setDraftContent('');
      }
      if (selectedNodeId === deleteTarget.id) setSelectedNodeId(null);
      setDeleteTarget(null);
    } catch (err) {
      console.error('[CruxEnvironment] delete failed:', err);
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const folderPathOf = (node: FileSystemNode): string =>
    node.id.startsWith('folder-') ? node.id.slice('folder-'.length) : '';

  const isEditableFileNode = (node: FileSystemNode): boolean => {
    if (node.type !== 'file') return false;
    const ft = determineFileType(node.name);
    return ft === 'code' || ft === 'text';
  };

  // Row actions menu + delete confirmation — both portaled, mounted in each layout.
  const renderRowMenuAndModal = () => (
    <>
      {rowMenu && (
        <FileTreeRowMenu
          node={rowMenu.node}
          anchor={rowMenu.anchor}
          isEditableFile={isEditableFileNode(rowMenu.node)}
          onClose={() => setRowMenu(null)}
          onEdit={() => handleEditFromMenu(rowMenu.node)}
          onDownload={() => handleDownloadNode(rowMenu.node)}
          onRename={() => handleBeginRename(rowMenu.node)}
          onDelete={() => setDeleteTarget(rowMenu.node)}
          onNewFile={() => beginCreate('file', folderPathOf(rowMenu.node))}
          onNewFolder={() => beginCreate('folder', folderPathOf(rowMenu.node))}
        />
      )}
      {deleteTarget && createPortal(
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => !isDeleting && setDeleteTarget(null)} />
          <div className="relative z-10 w-full max-w-sm rounded-2xl p-5 bg-white dark:bg-dark-input border-[0.5px] border-light-sidebar-stroke/15 dark:border-dark-sidebar-stroke/30 shadow-xl">
            <p className="text-sm font-semibold font-family-satoshi text-light-text-primary dark:text-white text-center mb-2">
              Delete "{deleteTarget.name}"?
            </p>
            <p className="text-xs font-family-satoshi text-light-text-secondary dark:text-white/60 text-center mb-4">
              {deleteTarget.type === 'folder'
                ? 'This permanently deletes the folder and everything inside it.'
                : 'This permanently deletes the file.'}
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
              >
                {isDeleting ? <span className="shimmer-red">Deleting</span> : 'Delete'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );

  // Shared props for every FileTreeItem (mobile + desktop).
  const treeItemProps = {
    activeFileId: activeFile?.id || null,
    onSelect: handleNodeSelect,
    expandedIds,
    onToggleExpand: handleToggleExpand,
    selectedNodeId,
    onSelectNode: handleSelectNode,
    creating,
    createError,
    onSubmitCreate: handleSubmitCreate,
    onCancelCreate: handleCancelCreate,
    renamingNodeId,
    renameError,
    onOpenMenu: handleOpenMenu,
    onSubmitRename: handleSubmitRename,
    onCancelRename: handleCancelRename,
  };

  const renderNewEntryActions = () => (
    sessionId ? (
      <div className="flex items-center gap-2 normal-case">
        <button onClick={() => beginCreate('file')} title="New File" className="group cursor-pointer">
          <img src={addFileIcon} alt="New File" className="w-4 h-4 opacity-60 group-hover:opacity-100 transition-opacity" />
        </button>
        <button onClick={() => beginCreate('folder')} title="New Folder" className="group cursor-pointer">
          <img src={addFolderIcon} alt="New Folder" className="w-4 h-4 opacity-60 group-hover:opacity-100 transition-opacity" />
        </button>
      </div>
    ) : null
  );

  const renderRootCreateInput = () => (
    creating && creating.parentPath === '' ? (
      <FileTreeCreateInput
        type={creating.type}
        depth={0}
        error={createError}
        onSubmit={handleSubmitCreate}
        onCancel={handleCancelCreate}
      />
    ) : null
  );


  // Header actions: while editing, swap the copy/download/edit row for
  // Save + Cancel. Shared between desktop and mobile headers.
  const renderEditControls = () => {
    if (isEditing) {
      return (
        <>
          <button
            onClick={handleCancelEdit}
            disabled={isSaving}
            className="px-3 py-1 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
            title="Discard changes"
          >
            Cancel
          </button>
          <button
            onClick={handleSaveEdit}
            disabled={isSaving}
            className="px-3 py-1 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-[#C96442] text-[#C96442] hover:bg-[#C96442]/10"
            title="Save changes"
          >
            {isSaving ? <span className="shimmer-orange">Saving</span> : 'Save'}
          </button>
        </>
      );
    }
    // Edit is triggered from the row's actions menu now, not the header.
    return null;
  };

  // File viewer content (shared between mobile and desktop)
  const renderFileViewer = () => {
    if (isLoadingFile) {
      return (
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className="animate-spin w-8 h-8 border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300 rounded-full"></div>
          <span className="text-[#808080] italic text-sm mt-4">Loading file...</span>
        </div>
      );
    }

    if (!activeFile) {
      return (
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <img src={SleepingCat} alt="No File" className="w-40 h-40 opacity-30 grayscale" />
          <span className="text-[#808080] italic text-sm max-w-50 text-center">
            No File Selected
          </span>
        </div>
      );
    }

    // Too large to preview: a graceful panel with a download escape hatch,
    // instead of choking the renderer or dumping a raw error.
    if (activeFile.tooLarge) {
      const relPath = activeFile.id.startsWith('file-') ? activeFile.id.slice(5) : null;
      return (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
          <span className="text-sm text-light-text-primary dark:text-white font-family-satoshi">
            Too large to preview
          </span>
          <span className="text-xs text-[#808080] dark:text-dark-text-secondary font-family-satoshi">
            {activeFile.name}{activeFile.byteSize ? ` · ${humanSize(activeFile.byteSize)}` : ''}
          </span>
          {sessionId && relPath && (
            <button
              onClick={() => downloadSessionFile(sessionId, relPath)}
              className="mt-2 px-4 py-1.5 rounded-lg text-xs font-family-satoshi border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white hover:bg-[#f0f0f0] dark:hover:bg-dark-input cursor-pointer"
            >
              Download
            </button>
          )}
        </div>
      );
    }

    // While editing, always show the raw text editor — even for Markdown/HTML
    // whose normal viewers render the source rather than letting you edit it.
    if (isEditing && isEditable) {
      return (
        <CodeViewer
          content={draftContent}
          language={getLanguageFromFilename(activeFile.name)}
          isEditing
          onChange={setDraftContent}
        />
      );
    }

    return (
      <>
        {isMarkdown && (
          <MarkdownViewer content={activeFile.content || ''} isPreviewMode={isPreviewMode} />
        )}
        {isHtml && (
          <HtmlViewer content={activeFile.content || ''} isPreviewMode={isPreviewMode} />
        )}
        {activeFile.fileType === 'image' && (
          <ImageViewer content={activeFile.content || ''} />
        )}
        {activeFile.fileType === 'pdf' && (
          <PdfViewer content={activeFile.content || ''} />
        )}
        {(activeFile.fileType === 'code' || activeFile.fileType === 'text') && !isMarkdown && !isHtml && (
          <CodeViewer
            content={activeFile.content || ''}
            language={getLanguageFromFilename(activeFile.name)}
          />
        )}
        {activeFile.fileType === 'office' && (() => {
          const variant = detectOfficeVariant(activeFile.name);
          if (!variant) return null;
          const relPath = activeFile.id.startsWith('file-') ? activeFile.id.slice(5) : null;
          return (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6">
              <span className={`text-[#808080] text-xs font-family-satoshi`}>No in-app preview</span>
              <OpenInOfficePill
                absolutePath={null}
                variant={variant}
                downloadMode={runtime === 'cloud'}
                onDownload={() => { if (sessionId && relPath) return downloadSessionFile(sessionId, relPath); }}
                onBeforeOpen={async () => {
                  if (!sessionId || !relPath) return null;
                  const { absolutePath } = await fetchFileNativePath(sessionId, relPath);
                  return absolutePath;
                }}
              />
            </div>
          );
        })()}
        {activeFile.fileType === 'unknown' && (
          <div className="flex flex-col items-center justify-center h-full opacity-50">
            <span className={`${colors.textColor}`}>Preview not available</span>
          </div>
        )}
      </>
    );
  };

  // === MOBILE LAYOUT ===
  if (isMobile) {
    // Mobile: show either explorer or viewer (not both)
    if (mobileViewerOpen && activeFile) {
      // Mobile file viewer (full screen)
      return (
        <div className={`h-full flex flex-col select-none`}>
          {/* Top strip */}
          <div className={`h-10 shrink-0 flex items-center justify-between px-4 ${colors.topStrip} border-b-[0.5px] ${colors.borderColor}`}>
            <FadeClip className={`font-mono font-bold text-lg ${colors.textColor} flex-1 min-w-0`}>{headerTitle}</FadeClip>
          </div>

          {/* File header with close button */}
          <div className={`h-8.75 flex items-center justify-between px-4 ${colors.sidebarBg} border-b-[0.5px] ${colors.borderColor}`}>
            <div className="flex items-center gap-2 min-w-0">
              <FileIcon name={activeFile.name} className="w-4 h-4 shrink-0" />
              <FadeClip className={`text-sm ${colors.textColor} flex-1 min-w-0`}>{activeFile.name}</FadeClip>
            </div>

            <div className="flex items-center gap-3">
              {!isEditing && renderInlineOfficePill()}

              {!isEditing && canPreview && (
                <button
                  onClick={() => activeFile && setPreviewToggle({ id: activeFile.id, value: !isPreviewMode })}
                  className="group cursor-pointer"
                  title={isPreviewMode ? "View Source" : "View Preview"}
                >
                  <img
                    src={getEyeIcon()}
                    alt="Preview"
                    className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity"
                  />
                </button>
              )}

              {!isEditing && canCopy && (
                <CopyButton text={activeFile!.content || ''} />
              )}


              {renderEditControls()}

              {/* Close / back button */}
              <button
                onClick={handleMobileCloseViewer}
                className="cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
              >
                <svg width="11" height="11" viewBox="0 0 11 11" className={colors.textColor}>
                  <line stroke="currentColor" strokeWidth="1.5" x1="1" y1="1" x2="10" y2="10" />
                  <line stroke="currentColor" strokeWidth="1.5" x1="10" y1="1" x2="1" y2="10" />
                </svg>
              </button>
            </div>
          </div>

          {/* Content Area */}
          <div className={`flex-1 overflow-auto custom-scrollbar relative p-0 ${colors.mainAreaBg}`}>
            {renderFileViewer()}
          </div>
        </div>
      );
    }

    // Mobile file explorer (full screen)
    return (
      <div className={`h-full flex flex-col select-none`}>
        {/* Top strip */}
        <div className={`h-10 shrink-0 flex items-center justify-between px-4 ${colors.topStrip} border-b-[0.5px] ${colors.borderColor}`}>
          <FadeClip className={`font-mono font-bold text-lg ${colors.textColor} flex-1 min-w-0`}>{headerTitle}</FadeClip>
          {truncated && (
            <span className="text-[#808080] text-xs ml-2 shrink-0">5000+ files (truncated)</span>
          )}
        </div>

        {/* Explorer header */}
        <div className={`h-8.75 shrink-0 px-4 flex items-center justify-between text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} uppercase border-b-[0.5px] ${colors.borderColor}`}>
          <div className="flex items-center opacity-80">
            <img src={FileExplorerIcon} alt="" className="w-5 h-5 mr-2" />
            {isFolderMode ? 'Project Files' : 'Explorer'}
          </div>
          {renderNewEntryActions()}
        </div>

        {/* File tree */}
        <div className={`flex-1 overflow-y-auto py-2 custom-scrollbar ${colors.sidebarBg}`} onClick={handleTreeBackgroundClick}>
          {renderRootCreateInput()}
          {isLoading && !hasFiles ? (
            <div className="flex flex-col items-center justify-center h-full">
              <div className="animate-spin w-5 h-5 border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300 rounded-full"></div>
              <span className="text-[#808080] text-xs mt-2 italic">Loading files...</span>
            </div>
          ) : hasFiles ? (
            fileTree.map((node) => (
              <FileTreeItem key={node.id} node={node} {...treeItemProps} />
            ))
          ) : !creating ? (
            <div className="flex flex-col items-center justify-center h-full px-4">
              <span className="text-[#808080] text-xs text-center italic">
                No files yet
              </span>
            </div>
          ) : null}
        </div>

        {renderRowMenuAndModal()}

        {/* Bottom strip */}
        <div className={`h-7.5 shrink-0 flex items-center justify-between px-4 ${colors.bottomStrip} border-t-[0.5px] ${colors.borderColor}`}>
          <span className={`text-xs ${colors.textColor} opacity-60`}>
            {hasFiles ? `${files.filter(f => !f.isDirectory).length} files` : ''}
          </span>
          {runtime === 'cloud' && fileCount > 1 && (
            <button
              onClick={handleDownloadZip}
              disabled={isZipping}
              title="Download all files as a zip"
              className="group flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <img src={ZipIcon} alt="Download zip" className="w-4 h-4 opacity-70 group-hover:opacity-100 transition-opacity" />
              <span className={`text-xs ${colors.textColor} opacity-60 group-hover:opacity-100 transition-opacity`}>
                {isZipping ? <span className="shimmer-muted">Zipping</span> : 'Download all'}
              </span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // === DESKTOP LAYOUT ===
  return (
    <div className={`h-full flex flex-col select-none`}>

      {/* 1. TOP STRIP */}
      <div className={`h-10 shrink-0 flex items-center justify-between px-4 ${colors.topStrip} border-b-[0.5px] ${colors.borderColor}`}>
        <FadeClip className={`font-mono font-bold text-lg ${colors.textColor} flex-1 min-w-0`}>{headerTitle}</FadeClip>
        {truncated && (
          <span className="text-[#808080] text-xs ml-2 shrink-0">5000+ files (truncated)</span>
        )}
      </div>

      {/* 2. MIDDLE AREA */}
      <div className="flex-1 flex overflow-hidden">

        {/* Left: Explorer */}
        <div className={`w-50 flex flex-col shrink-0 ${colors.sidebarBg} border-r-[0.5px] ${colors.borderColor}`}>
          <div className={`h-8.75 shrink-0 px-4 flex items-center justify-between text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} uppercase border-b-[0.5px] ${colors.borderColor}`}>
            <div className="flex items-center opacity-80">
              <img src={FileExplorerIcon} alt="" className="w-5 h-5 mr-2" />
              {isFolderMode ? 'Project Files' : 'Explorer'}
            </div>
            {renderNewEntryActions()}
          </div>

          <div className="flex-1 overflow-y-auto py-2 custom-scrollbar" onClick={handleTreeBackgroundClick}>
            {renderRootCreateInput()}
            {isLoading && !hasFiles ? (
              <div className="flex flex-col items-center justify-center h-full">
                <div className="animate-spin w-5 h-5 border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300 rounded-full"></div>
                <span className="text-[#808080] text-xs mt-2 italic">Loading files...</span>
              </div>
            ) : hasFiles ? (
              fileTree.map((node) => (
                <FileTreeItem key={node.id} node={node} {...treeItemProps} />
              ))
            ) : !creating ? (
              <div className="flex flex-col items-center justify-center h-full px-4">
                <span className="text-[#808080] text-xs text-center italic">
                  No files yet
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Viewer */}
        <div className={`flex-1 flex flex-col ${colors.mainAreaBg} overflow-hidden relative min-w-0`}>

          {/* File Tab Header */}
          {activeFile && (
            <div className={`h-8.75 flex items-center justify-between px-4 ${colors.sidebarBg} border-b-[0.5px] ${colors.borderColor}`}>
              <div className="flex items-center gap-2">
                <FileIcon name={activeFile.name} className="w-4 h-4" />
                <span className={`text-sm ${colors.textColor}`}>{activeFile.name}</span>
              </div>

              <div className="flex items-center gap-3">
                {!isEditing && renderInlineOfficePill()}

                {!isEditing && canPreview && (
                   <button
                     onClick={() => activeFile && setPreviewToggle({ id: activeFile.id, value: !isPreviewMode })}
                     className="group cursor-pointer"
                     title={isPreviewMode ? "View Source" : "View Preview"}
                   >
                     <img
                       src={getEyeIcon()}
                       alt="Preview"
                       className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity"
                     />
                   </button>
                )}

                {!isEditing && canCopy && (
                  <CopyButton text={activeFile!.content || ''} />
                )}


                {renderEditControls()}
              </div>
            </div>
          )}

          {/* Content Area */}
          <div className="flex-1 overflow-auto custom-scrollbar relative p-0">
            {renderFileViewer()}
          </div>

        </div>
      </div>

      {renderRowMenuAndModal()}

      {/* 3. BOTTOM STRIP */}
      <div className={`h-7.5 shrink-0 flex items-center justify-between px-4 ${colors.bottomStrip} border-t-[0.5px] ${colors.borderColor}`}>
        <span className={`text-xs ${colors.textColor} opacity-60`}>
          {hasFiles ? `${files.filter(f => !f.isDirectory).length} files` : ''}
        </span>
        {runtime === 'cloud' && fileCount > 1 && (
          <button
            onClick={handleDownloadZip}
            disabled={isZipping}
            title="Download all files as a zip"
            className="group flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <img src={ZipIcon} alt="Download zip" className="w-4 h-4 opacity-70 group-hover:opacity-100 transition-opacity" />
            <span className={`text-xs ${colors.textColor} opacity-60 group-hover:opacity-100 transition-opacity`}>
              {isZipping ? <span className="shimmer-muted">Zipping</span> : 'Download all'}
            </span>
          </button>
        )}
      </div>

    </div>
  );
};

export default memo(CruxEnvironment);
