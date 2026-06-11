import { useState, useEffect, useMemo, memo} from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useCowork } from '../../context/CoworkContext';
import { useProjectFiles } from '../../hooks/useProjectFiles';
import type { FileSystemNode, FileEntry } from '../../types/chat';
import FileTreeItem from './FileTreeItem';
import FileIcon from '../common/FileIcon';
import CodeViewer from './viewers/CodeViewer';
import ImageViewer from './viewers/ImageViewer';
import PdfViewer from './viewers/PdfViewer';
import HtmlViewer from './viewers/HtmlViewer';
import MarkdownViewer from './viewers/MarkdownViewer';
import DownloadWhite from '../../assets/download-white.svg';
import DownloadBlack from '../../assets/download.svg';
import FileExplorerIcon from '../../assets/file-explorer.svg';
import SleepingCat from '../../assets/sleeping-cat-gray.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import ClosedEyeWhite from '../../assets/closed-eye-white.svg';
import OpenEyeBlack from '../../assets/open-eye.svg';
import ClosedEyeBlack from '../../assets/closed-eye.svg';
import EditWhite from '../../assets/edit-white.svg';
import EditBlack from '../../assets/edit-black.svg';
import useIsMobile from '../../hooks/useIsMobile';
import OpenInOfficePill, { detectOfficeVariant } from '../common/OpenInOfficePill';
import CopyButton from '../common/CopyButton';
import ZipIcon from '../../assets/file-icons/zip.svg';
import { fetchFileNativePath, saveFileContent, downloadSessionFile, downloadSessionZip } from '../../api/coworkApi';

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
const CruxEnvironment = () => {
  const { theme } = useTheme();
  const { sessionId, folderPath, folderName, runtime } = useCowork();
  const {
    files,
    activeFile,
    isLoading,
    isLoadingFile,
    truncated,
    loadFileContent,
    setActiveFile,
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

  // Reset edit mode when switching files
  useEffect(() => {
    setIsEditing(false);
    setDraftContent('');
  }, [activeFile?.id]);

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

  const downloadIcon = isDark ? DownloadWhite : DownloadBlack;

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

  // Download the currently-open file. Works in cloud mode too — the backend
  // proxies the bytes from the cloud device, then we save them via the browser.
  const handleDownloadFile = async () => {
    if (!sessionId || !activeFile) return;
    const relPath = activeFile.id.startsWith('file-') ? activeFile.id.slice(5) : null;
    if (!relPath) return;
    try {
      await downloadSessionFile(sessionId, relPath);
    } catch (err) {
      console.error('[CruxEnvironment] Failed to download file:', err);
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

  const editIcon = isDark ? EditWhite : EditBlack;

  // Header actions: while editing, swap the copy/download/edit row for
  // Save + Cancel. Shared between desktop and mobile headers.
  const renderEditControls = () => {
    if (isEditing) {
      return (
        <>
          <button
            onClick={handleCancelEdit}
            disabled={isSaving}
            className={`text-xs px-2 py-0.5 rounded ${colors.textColor} opacity-60 hover:opacity-100 transition-opacity cursor-pointer disabled:opacity-30`}
            title="Discard changes"
          >
            Cancel
          </button>
          <button
            onClick={handleSaveEdit}
            disabled={isSaving}
            className="text-xs px-2 py-0.5 rounded bg-[#C96442] text-white hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            title="Save changes"
          >
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </>
      );
    }
    if (!isEditable) return null;
    return (
      <button onClick={handleStartEdit} className="group cursor-pointer" title="Edit file">
        <img
          src={editIcon}
          alt="Edit"
          className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity"
        />
      </button>
    );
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
            <span className={`font-mono font-bold text-lg ${colors.textColor} truncate`}>{headerTitle}</span>
          </div>

          {/* File header with close button */}
          <div className={`h-8.75 flex items-center justify-between px-4 ${colors.sidebarBg} border-b-[0.5px] ${colors.borderColor}`}>
            <div className="flex items-center gap-2">
              <FileIcon name={activeFile.name} className="w-4 h-4" />
              <span className={`text-sm ${colors.textColor} truncate`}>{activeFile.name}</span>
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

              {!isEditing && (
                <button onClick={handleDownloadFile} className="group" title="Download">
                  <img src={downloadIcon} alt="Download" className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity cursor-pointer" />
                </button>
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
          <span className={`font-mono font-bold text-lg ${colors.textColor} truncate`}>{headerTitle}</span>
          {truncated && (
            <span className="text-[#808080] text-xs ml-2 shrink-0">5000+ files (truncated)</span>
          )}
        </div>

        {/* Explorer header */}
        <div className={`h-8.75 shrink-0 px-4 flex items-center text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} opacity-80 uppercase border-b-[0.5px] ${colors.borderColor}`}>
          <img src={FileExplorerIcon} alt="" className="w-5 h-5 mr-2" />
          {isFolderMode ? 'Project Files' : 'Explorer'}
        </div>

        {/* File tree */}
        <div className={`flex-1 overflow-y-auto py-2 custom-scrollbar ${colors.sidebarBg}`}>
          {isLoading && !hasFiles ? (
            <div className="flex flex-col items-center justify-center h-full">
              <div className="animate-spin w-5 h-5 border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300 rounded-full"></div>
              <span className="text-[#808080] text-xs mt-2 italic">Loading files...</span>
            </div>
          ) : hasFiles ? (
            fileTree.map((node) => (
              <FileTreeItem
                key={node.id}
                node={node}
                activeFileId={activeFile?.id || null}
                onSelect={handleNodeSelect}
              />
            ))
          ) : (
            <div className="flex flex-col items-center justify-center h-full px-4">
              <span className="text-[#808080] text-xs text-center italic">
                No files yet
              </span>
            </div>
          )}
        </div>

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
                {isZipping ? 'Zipping…' : 'Download all'}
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
        <span className={`font-mono font-bold text-lg ${colors.textColor} truncate`}>{headerTitle}</span>
        {truncated && (
          <span className="text-[#808080] text-xs ml-2 shrink-0">5000+ files (truncated)</span>
        )}
      </div>

      {/* 2. MIDDLE AREA */}
      <div className="flex-1 flex overflow-hidden">

        {/* Left: Explorer */}
        <div className={`w-50 flex flex-col shrink-0 ${colors.sidebarBg} border-r-[0.5px] ${colors.borderColor}`}>
          <div className={`h-8.75 shrink-0 px-4 flex items-center text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} opacity-80 uppercase border-b-[0.5px] ${colors.borderColor}`}>
            <img src={FileExplorerIcon} alt="" className="w-5 h-5 mr-2" />
            {isFolderMode ? 'Project Files' : 'Explorer'}
          </div>

          <div className="flex-1 overflow-y-auto py-2 custom-scrollbar">
            {isLoading && !hasFiles ? (
              <div className="flex flex-col items-center justify-center h-full">
                <div className="animate-spin w-5 h-5 border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300 rounded-full"></div>
                <span className="text-[#808080] text-xs mt-2 italic">Loading files...</span>
              </div>
            ) : hasFiles ? (
              fileTree.map((node) => (
                <FileTreeItem
                  key={node.id}
                  node={node}
                  activeFileId={activeFile?.id || null}
                  onSelect={handleNodeSelect}
                />
              ))
            ) : (
              <div className="flex flex-col items-center justify-center h-full px-4">
                <span className="text-[#808080] text-xs text-center italic">
                  No files yet
                </span>
              </div>
            )}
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

                {!isEditing && (
                  <button onClick={handleDownloadFile} className="group" title="Download">
                    <img src={downloadIcon} alt="Download" className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity cursor-pointer" />
                  </button>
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
              {isZipping ? 'Zipping…' : 'Download all'}
            </span>
          </button>
        )}
      </div>

    </div>
  );
};

export default memo(CruxEnvironment);
