import { useState, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { mockFileSystem } from '../../data/mockFileSystem';
import type { FileSystemNode } from '../../data/mockFileSystem';
import FileTreeItem, { getFileIcon } from './FileTreeItem';
import CodeViewer from './viewers/CodeViewer';
import ImageViewer from './viewers/ImageViewer';
import PdfViewer from './viewers/PdfViewer';
import HtmlViewer from './viewers/HtmlViewer';
import MarkdownViewer from './viewers/MarkdownViewer';
import DownloadWhite from '../../assets/download-white.svg'; 
import DownloadBlack from '../../assets/download.svg'; 
import ZipIcon from '../../assets/zip-folder.svg'; 
import FileExplorerIcon from '../../assets/file-explorer.svg';
import SleepingCat from '../../assets/sleeping-cat-gray.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import ClosedEyeWhite from '../../assets/closed-eye-white.svg';
import OpenEyeBlack from '../../assets/open-eye.svg';
import ClosedEyeBlack from '../../assets/closed-eye.svg';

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

const CruxEnvironment = () => {
  const { theme } = useTheme();
  const [activeFile, setActiveFile] = useState<FileSystemNode | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  
  const isDark = theme === 'dark';

  // Reset preview mode when switching files
  useEffect(() => {
    setIsPreviewMode(false);
  }, [activeFile?.id]);

  // Theme Configs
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

  // Eye Icon Logic
  const getEyeIcon = () => {
    if (isPreviewMode) {
      return isDark ? OpenEyeWhite : OpenEyeBlack;
    }
    return isDark ? ClosedEyeWhite : ClosedEyeBlack;
  };

  // Check file types
  const isMarkdown = activeFile?.name.endsWith('.md');
  const isHtml = activeFile?.name.endsWith('.html');

  // Allow preview toggle for BOTH types
  const canPreview = isMarkdown || isHtml;

  return (
    <div className={`h-full flex flex-col border-l-[0.5px] ${colors.borderColor} select-none`}>
      
      {/* 1. TOP STRIP */}
      <div className={`h-[40px] shrink-0 flex items-center justify-between px-4 ${colors.topStrip} border-b-[0.5px] ${colors.borderColor}`}>
        <span className={`font-mono font-bold text-lg ${colors.textColor}`}>CRUX Environment</span>
      </div>

      {/* 2. MIDDLE AREA */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* Left: Explorer */}
        <div className={`w-[200px] flex flex-col shrink-0 ${colors.sidebarBg} border-r-[0.5px] ${colors.borderColor}`}>
          <div className={`h-[35px] shrink-0 px-4 flex items-center text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} opacity-80 uppercase border-b-[0.5px] ${colors.borderColor}`}>
            <img src={FileExplorerIcon} alt="" className="w-5 h-5 mr-2" />
            Explorer
          </div>
          <div className="flex-1 overflow-y-auto py-2 custom-scrollbar">
            {mockFileSystem.map((node) => (
              <FileTreeItem 
                key={node.id} 
                node={node} 
                activeFileId={activeFile?.id || null} 
                onSelect={setActiveFile} 
              />
            ))}
          </div>
        </div>

        {/* Right: Viewer */}
        <div className={`flex-1 flex flex-col ${colors.mainAreaBg} overflow-hidden relative`}>
          
          {/* File Tab Header */}
          {activeFile && (
            <div className={`h-[35px] flex items-center justify-between px-4 ${colors.sidebarBg} border-b-[0.5px] ${colors.borderColor}`}>
              <div className="flex items-center gap-2">
                <img src={getFileIcon(activeFile, isDark)} alt="icon" className="w-4 h-4 opacity-70" />
                <span className={`text-sm ${colors.textColor}`}>{activeFile.name}</span>
              </div>
              
              <div className="flex items-center gap-3">
                {/* PREVIEW TOGGLE (Only for Markdown) */}
                {canPreview && (
                   <button 
                     onClick={() => setIsPreviewMode(!isPreviewMode)}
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

                <button className="group" title="Download">
                  <img src={downloadIcon} alt="Download" className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity cursor-pointer" />
                </button>
              </div>
            </div>
          )}

          {/* Content Area */}
          <div className="flex-1 overflow-auto custom-scrollbar relative p-0">
            {activeFile ? (
              <>
                {/* 1. Markdown Logic */}
                {isMarkdown && (
                  <MarkdownViewer content={activeFile.content || ''} isPreviewMode={isPreviewMode} />
                )}

                {/* 2. HTML Logic */}
                {isHtml && (
                  <HtmlViewer content={activeFile.content || ''} isPreviewMode={isPreviewMode} />
                )}

                {/* 3. Image Logic */}
                {activeFile.fileType === 'image' && (
                  <ImageViewer content={activeFile.content || ''} />
                )}

                {/* 4. PDF Logic */}
                {activeFile.fileType === 'pdf' && (
                  <PdfViewer content={activeFile.content || ''} />
                )}

                {/* 5. Generic Code/Text Logic (The Fix) */}
                {/* Added !isHtml to prevent double rendering */}
                {(activeFile.fileType === 'code' || activeFile.fileType === 'text') && !isMarkdown && !isHtml && (
                  <CodeViewer 
                    content={activeFile.content || ''} 
                    language={getLanguageFromFilename(activeFile.name)}
                    />
                )}
                
                {/* 6. Fallback/Unknown */}
                {activeFile.fileType === 'unknown' && (
                   <div className="flex flex-col items-center justify-center h-full opacity-50">
                     <span className={`${colors.textColor}`}>Preview not available</span>
                  </div>
                )}
              </>
            ) : (
              // EMPTY STATE
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <img src={SleepingCat} alt="No File" className="w-40 h-40 opacity-30 grayscale" />
                <span className="text-[#808080] italic text-sm max-w-[200px] text-center">
                  No File Selected
                </span>
              </div>
            )}
          </div>

        </div>
      </div>

      {/* 3. BOTTOM STRIP */}
      <div className={`h-[30px] shrink-0 flex items-center px-4 ${colors.bottomStrip} border-t-[0.5px] ${colors.borderColor}`}>
        <button className="flex items-center gap-2 hover:opacity-80 transition-opacity cursor-pointer">
          <img src={ZipIcon} alt="Zip" className="w-4 h-4" />
          <span className={`text-xs ${colors.textColor}`}>Download as zip</span>
        </button>
      </div>

    </div>
  );
};

export default CruxEnvironment;