import { useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { mockFileSystem } from '../../data/mockFileSystem';
import type { FileSystemNode } from '../../data/mockFileSystem';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import FileTreeItem, { getFileIcon } from './FileTreeItem'; 
import DownloadWhite from '../../assets/download-white.svg'; 
import DownloadBlack from '../../assets/download.svg'; 
import ZipIcon from '../../assets/zip-folder.svg'; 
import FileExplorerIcon from '../../assets/file-explorer.svg';
import SleepingCat from '../../assets/sleeping-cat-gray.svg';

const CruxEnvironment = () => {
  const { theme } = useTheme();
  const [activeFile, setActiveFile] = useState<FileSystemNode | null>(null);
  
  const isDark = theme === 'dark';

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

  return (
    <div className={`h-full flex flex-col border-l ${colors.borderColor} select-none`}>
      
      {/* 1. TOP STRIP */}
      <div className={`h-[40px] shrink-0 flex items-center justify-between px-4 ${colors.topStrip} border-b ${colors.borderColor}`}>
        <span className={`font-mono font-bold text-lg ${colors.textColor}`}>CRUX Environment</span>
      </div>

      {/* 2. MIDDLE AREA (Split: Explorer | Viewer) */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* Left: Explorer Sidebar */}
        <div className={`w-[200px] flex flex-col shrink-0 ${colors.sidebarBg} border-r ${colors.borderColor}`}>
          <div className={`h-[35px] shrink-0 px-4 flex items-center text-xs font-bold tracking-wider ${colors.explorerBg} ${colors.textColor} opacity-80 uppercase border-b ${colors.borderColor}`}>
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

        {/* Right: Main Content Viewer */}
        <div className={`flex-1 flex flex-col ${colors.mainAreaBg} overflow-hidden relative`}>
          
          {/* Active File Tab */}
          {activeFile && (
            <div className={`h-[35px] flex items-center justify-between px-4 ${colors.sidebarBg} border-b ${colors.borderColor}`}>
              <div className="flex items-center gap-2">
                <img 
                  src={getFileIcon(activeFile, isDark)} 
                  alt="icon" 
                  className="w-4 h-4 opacity-70" 
                />
                <span className={`text-sm ${colors.textColor}`}>{activeFile.name}</span>
              </div>
              <button className="group">
                <img src={downloadIcon} alt="Download" className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity cursor-pointer" />
              </button>
            </div>
          )}

          {/* Content Area */}
          <div className="flex-1 overflow-auto custom-scrollbar relative p-0">
            {activeFile ? (
              <>
                {activeFile.fileType === 'code' && (
                  <SyntaxHighlighter
                    language="python"
                    style={isDark ? oneDark : oneLight}
                    customStyle={{ margin: 0, padding: '20px', height: '100%', fontSize: '14px', background: 'transparent' }}
                  >
                    {activeFile.content || ''}
                  </SyntaxHighlighter>
                )}
                {activeFile.fileType === 'text' && (
                  <pre className={`p-6 font-mono text-sm ${colors.textColor} whitespace-pre-wrap`}>
                    {activeFile.content}
                  </pre>
                )}
                {activeFile.fileType === 'image' && (
                  <div className="flex items-center justify-center h-full">
                    <img src={activeFile.content} alt="Preview" className="max-w-full max-h-[80%]" />
                  </div>
                )}
                {(activeFile.fileType === 'pdf' || activeFile.fileType === 'unknown') && (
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
      <div className={`h-[30px] shrink-0 flex items-center px-4 ${colors.bottomStrip} border-t ${colors.borderColor}`}>
        <button className="flex items-center gap-2 hover:opacity-80 transition-opacity cursor-pointer">
          <img src={ZipIcon} alt="Zip" className="w-4 h-4" />
          <span className={`text-xs ${colors.textColor}`}>Download as zip</span>
        </button>
      </div>

    </div>
  );
};

export default CruxEnvironment;