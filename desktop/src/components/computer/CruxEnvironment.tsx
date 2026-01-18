import { useState, useEffect, useMemo } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import type { FileSystemNode } from '../../types/chat';
import type { ArtifactFile } from '../../types/chat';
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

const BASE_URL = 'http://localhost:8000';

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
  if (['md'].includes(ext)) return 'code';
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'json', 'html', 'css', 'sql', 'sh', 'yaml', 'yml'].includes(ext)) return 'code';
  return 'text';
};

const CruxEnvironment = () => {
  const { theme } = useTheme();
  const { artifacts } = useEnvironment();
  const [activeFile, setActiveFile] = useState<FileSystemNode | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  
  const isDark = theme === 'dark';

  // Reset preview mode when switching files
  useEffect(() => {
    setIsPreviewMode(false);
  }, [activeFile?.id]);

  // Function to load artifact content from backend
  const loadArtifactContent = async (artifact: ArtifactFile) => {
    setIsLoadingFile(true);
    const fileType = determineFileType(artifact.filename);

    try {
      let content = '';
      
      const encodedFilename = artifact.filename.split('/').map(encodeURIComponent).join('/');
      const downloadUrl = `${BASE_URL}/download/${artifact.planId}/${encodedFilename}`;
      
      if (fileType === 'image') {
        content = downloadUrl;
      } else {
        const response = await fetch(downloadUrl);
        
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Server returned ${response.status}: ${errText}`);
        }
        content = await response.text();
      }

      const fileNode: FileSystemNode = {
        id: `file-${artifact.filename}`,
        name: artifact.filename.split('/').pop() || artifact.filename,
        type: 'file',
        fileType,
        content
      };

      setActiveFile(fileNode);
    } catch (error) {
      console.error('Failed to load artifact:', error);
      const errorNode: FileSystemNode = {
        id: 'error',
        name: artifact.filename,
        type: 'file',
        fileType: 'text',
        content: `Error loading file: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
      setActiveFile(errorNode);
    } finally {
      setIsLoadingFile(false);
    }
  };

  // Convert flat artifacts list to nested FileSystemNode tree
  const artifactTree = useMemo(() => {
    if (!artifacts || artifacts.length === 0) return [];
    
    const root: FileSystemNode[] = [];

    artifacts.forEach((artifact) => {
      const parts = artifact.filename.split('/'); 
      let currentLevel = root;

      parts.forEach((part, index) => {
        const isFile = index === parts.length - 1;
        
        let node = currentLevel.find(n => n.name === part);

        if (!node) {
          const newNode: FileSystemNode = {
            id: isFile ? `file-${artifact.filename}` : `folder-${part}-${index}-${Math.random().toString(36).substr(2, 5)}`,
            name: part,
            type: isFile ? 'file' : 'folder',
            fileType: isFile ? determineFileType(part) : 'text', 
            children: isFile ? undefined : [],
            content: '' 
          };
          
          currentLevel.push(newNode);
          node = newNode;
        }

        if (!isFile && node.type === 'folder' && node.children) {
          currentLevel = node.children;
        }
      });
    });

    return root;
  }, [artifacts]);

  // Selection handler
  const handleNodeSelect = (node: FileSystemNode) => {
    if (node.type === 'file' && artifacts) {
      if (node.id.startsWith('file-')) {
        const fullFilename = node.id.replace('file-', '');
        const artifact = artifacts.find(a => a.filename === fullFilename);
        
        if (artifact) {
          loadArtifactContent(artifact);
        } else {
            console.error('Artifact not found for node:', node.id);
        }
      }
    }
  };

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

  const getEyeIcon = () => {
    if (isPreviewMode) {
      return isDark ? OpenEyeWhite : OpenEyeBlack;
    }
    return isDark ? ClosedEyeWhite : ClosedEyeBlack;
  };

  const isMarkdown = activeFile?.name.endsWith('.md');
  const isHtml = activeFile?.name.endsWith('.html');
  const canPreview = isMarkdown || isHtml;

  const handleDownloadZip = () => {
    if (!artifacts || artifacts.length === 0) return;
    const planId = artifacts[0].planId;
    window.location.href = `${BASE_URL}/download_all/${planId}`;
  };

  const hasArtifacts = artifacts && artifacts.length > 0;

  return (
    <div className={`h-full flex flex-col border-l-[0.5px] ${colors.borderColor} select-none`}>
      
      {/* 1. TOP STRIP */}
      <div className={`h-10 shrink-0 flex items-center justify-between px-4 ${colors.topStrip} border-b-[0.5px] ${colors.borderColor}`}>
        <span className={`font-mono font-bold text-lg ${colors.textColor}`}>CRUX Environment</span>
      </div>

      {/* 2. MIDDLE AREA */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* Left: Explorer */}
        <div className={`w-50 flex flex-col shrink-0 ${colors.sidebarBg} border-r-[0.5px] ${colors.borderColor}`}>
          <div className={`h-8.75 shrink-0 px-4 flex items-center text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} opacity-80 uppercase border-b-[0.5px] ${colors.borderColor}`}>
            <img src={FileExplorerIcon} alt="" className="w-5 h-5 mr-2" />
            {hasArtifacts ? 'Generated Files' : 'Explorer'}
          </div>
          
          <div className="flex-1 overflow-y-auto py-2 custom-scrollbar">
            {hasArtifacts ? (
              artifactTree.map((node) => (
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
                  No files generated yet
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
                <img src={getFileIcon(activeFile, isDark)} alt="icon" className="w-4 h-4 opacity-70" />
                <span className={`text-sm ${colors.textColor}`}>{activeFile.name}</span>
              </div>
              
              <div className="flex items-center gap-3">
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
            {isLoadingFile ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <div className="animate-spin w-8 h-8 border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300 rounded-full"></div>
                <span className="text-[#808080] italic text-sm mt-4">Loading file...</span>
              </div>
            ) : activeFile ? (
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
                
                {activeFile.fileType === 'unknown' && (
                   <div className="flex flex-col items-center justify-center h-full opacity-50">
                     <span className={`${colors.textColor}`}>Preview not available</span>
                  </div>
                )}
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <img src={SleepingCat} alt="No File" className="w-40 h-40 opacity-30 grayscale" />
                <span className="text-[#808080] italic text-sm max-w-50 text-center">
                  No File Selected
                </span>
              </div>
            )}
          </div>

        </div>
      </div>

      {/* 3. BOTTOM STRIP */}
      <div className={`h-7.5 shrink-0 flex items-center px-4 ${colors.bottomStrip} border-t-[0.5px] ${colors.borderColor}`}>
        {hasArtifacts && (
          <button 
            onClick={handleDownloadZip}
            className="flex items-center gap-2 hover:opacity-80 transition-opacity cursor-pointer"
          >
            <img src={ZipIcon} alt="Zip" className="w-4 h-4" />
            <span className={`text-xs ${colors.textColor}`}>Download as zip</span>
          </button>
        )}
      </div>

    </div>
  );
};

export default CruxEnvironment;