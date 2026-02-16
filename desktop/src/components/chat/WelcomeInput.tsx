import { useState, useRef, useEffect, useCallback } from 'react';
import { useTheme } from '../../context/ThemeContext';
import PlusMenu from './PlusMenu';
import AtMentionsDropdown from './AtMentionsDropdown';
import WebSearchCapsule from './WebSearchCapsule';
import SearchModeMenu from './SearchModeMenu';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import MicWhite from '../../assets/mic-white.svg';
import MicBlack from '../../assets/mic-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import { useLocation } from 'react-router-dom';
import CoworkCapsule from '../cowork/CoworkCapsule';
import CoworkPlusMenu from '../cowork/CoworkPlusMenu';
import type { Attachment } from '../../types/chat';
import FileAttachmentRow from '../uploads/FileAttachmentRow';
import WorkspaceWhite from '../../assets/workspace-white.svg';
import WorkspaceBlack from '../../assets/workspace-black.svg';
import { useCowork } from '../../context/CoworkContext';
import { uploadImage, fetchAvailableMCPs, getMCPStatus, connectMCP, disconnectMCP } from '../../api/coworkApi';
import type { ChatImage, MCPInfo } from '../../types/cowork';

interface WelcomeInputProps {
  onSendMessage?: (text: string, mode?: string, attachments?: Attachment[]) => void;
  isChatMode?: boolean;
}

const WelcomeInput = ({ onSendMessage, isChatMode = false }: WelcomeInputProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- STATE ---
  const [inputText, setInputText] = useState('');
  const [boxHeight, setBoxHeight] = useState(120);

  // Menu States
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isAtMenuOpen, setIsAtMenuOpen] = useState(false);

  // Search Mode States
  const [activeMode, setActiveMode] = useState<string | null>(null); // 'web' | null
  const [searchMode, setSearchMode] = useState<string>('instant');   // 'instant'|'deep'|'finance'|'academic'
  const [isSearchMenuOpen, setIsSearchMenuOpen] = useState(false);

  // cowork mode
  const location = useLocation();
  const isCowork = location.pathname.includes('/cowork');
  const coworkContext = isCowork ? useCowork() : null;
  const [localCoworkMode, setLocalCoworkMode] = useState<'build' | 'plan'>('build');
  const coworkMode = coworkContext?.coworkMode ?? localCoworkMode;
  const setCoworkMode = coworkContext?.setCoworkMode ?? setLocalCoworkMode;
  const isResuming = coworkContext?.isResuming ?? false;

  // File/Folder upload
  const [selectedFiles, setSelectedFiles] = useState<Attachment[]>([]);
  const [localSelectedFolder, setLocalSelectedFolder] = useState<{ path: string; name: string } | null>(null);

  // Available MCPs for cowork
  const [availableMcps, setAvailableMcps] = useState<MCPInfo[]>([]);
  const [selectedMcp, setSelectedMcp] = useState<string | null>(null);
  const [isCoworkPlusMenuOpen, setIsCoworkPlusMenuOpen] = useState(false);

  // Use context folder state if available
  const selectedFolder = coworkContext?.folderPath 
    ? { path: coworkContext.folderPath, name: coworkContext.folderName || 'Workspace' }
    : localSelectedFolder;


  const hasUploadingFiles = selectedFiles.some(f => f.uploading);
  const hasReadyFiles = selectedFiles.some(f => !f.uploading && !f.error && (isCowork ? f.uploadedId : true));
  const canSend = (inputText.trim().length > 0 || hasReadyFiles) && !hasUploadingFiles && !isResuming;

  // Fetch available MCPs for cowork mode
  const loadAvailableMcps = useCallback(async () => {
    try {
      const mcps = await fetchAvailableMCPs();
      setAvailableMcps(mcps);
    } catch (err) {
      console.error('[WelcomeInput] Failed to load MCPs:', err);
    }
  }, []);

  // Restore connected MCP state from server
  const loadMCPStatus = useCallback(async () => {
    try {
      const { status } = await getMCPStatus();
      // Find the first connected MCP
      const connectedMcp = Object.entries(status).find(([, value]) => value.connected);
      if (connectedMcp) {
        setSelectedMcp(connectedMcp[0]);
      }
    } catch (err) {
      console.error('[WelcomeInput] Failed to load MCP status:', err);
    }
  }, []);

  useEffect(() => {
    if (isCowork) {
      loadAvailableMcps();
      loadMCPStatus();
    }
  }, [isCowork, loadAvailableMcps, loadMCPStatus]);
  

  // --- ICONS LOGIC ---
  const plusIcon = isDark ? PlusWhite : PlusBlack;
  const micIcon = isDark ? MicWhite : MicBlack;

  let currentArrowIcon;
  if (isDark) {
    currentArrowIcon = canSend ? UpArrowBlack : UpArrowWhite;
  } else {
    currentArrowIcon = UpArrowBlack;
  }

  let sendButtonBg;
  if (isDark) {
    sendButtonBg = canSend ? 'bg-white' : 'bg-dark-circle-bg';
  } else {
    sendButtonBg = canSend ? 'bg-light-stroke' : 'bg-[#E6FADE]';
  }

  // --- HANDLERS ---
  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInputText(val);

    // Check for '@' trigger
    if (val.endsWith('@') && (val.length === 1 || val[val.length - 2] === ' ')) {
      setIsAtMenuOpen(true);
    }
    else if (!val.includes('@')) {
      setIsAtMenuOpen(false);
    }
  };

  const activateMode = (mode: string) => {
    if (mode === 'web') {
      setActiveMode('web');
    } else if (mode === 'agent') {
      setActiveMode('agent');
    } else {
      setActiveMode(mode);
    }

    setIsPlusMenuOpen(false);
    setIsAtMenuOpen(false);

    if (inputText.endsWith('@')) {
      setInputText(prev => prev.slice(0, -1));
    }
    textareaRef.current?.focus();
  };

  const removeMode = () => {
    setActiveMode(null);
    setIsSearchMenuOpen(false);
    textareaRef.current?.focus();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;

    const files = Array.from(e.target.files);
    
    // Reset input so same file can be selected again
    if (fileInputRef.current) fileInputRef.current.value = '';

    for (const file of files) {
      const attachmentId = Math.random().toString(36).substring(7);

      // In Cowork mode: validate image and upload immediately
      if (isCowork) {
        if (!file.type.startsWith('image/')) {
          console.warn('[Upload] Skipping non-image file:', file.name);
          continue;
        }

        // Add with uploading state
        setSelectedFiles(prev => [...prev, {
          id: attachmentId,
          file,
          uploading: true,
        }]);

        // Upload to backend
        try {
          const result = await uploadImage(file);
          
          // Update with uploadedId
          setSelectedFiles(prev => prev.map(att => 
            att.id === attachmentId 
              ? { ...att, uploading: false, uploadedId: result.id }
              : att
          ));
          console.log('[Upload] Success:', file.name, '→', result.id);
        } catch (err) {
          // Mark as error
          setSelectedFiles(prev => prev.map(att =>
            att.id === attachmentId
              ? { ...att, uploading: false, error: 'Upload failed' }
              : att
          ));
          console.error('[Upload] Failed:', file.name, err);
        }
      } else {
        // Non-Cowork mode: just add the file
        setSelectedFiles(prev => [...prev, { id: attachmentId, file }]);
      }
    }
  };

  const removeFile = (id: string) => {
    setSelectedFiles(prev => prev.filter(f => f.id !== id));
  };

  const triggerFileUpload = () => {
    fileInputRef.current?.click();
  };

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const saved = {
      position: textarea.style.position,
      height: textarea.style.height,
      flex: textarea.style.flex,
    };

    textarea.style.position = 'absolute';
    textarea.style.height = 'auto';
    textarea.style.flex = 'none';
    
    const contentHeight = textarea.scrollHeight;
    
    textarea.style.position = saved.position;
    textarea.style.height = saved.height;
    textarea.style.flex = saved.flex;

    // Constants
    const TOOLBAR_HEIGHT = 56;
    const FILE_ROW_HEIGHT = 85;
    const MIN_TEXTAREA = 52;
    const EXPANSION_THRESHOLD = 30;
    const MIN_BOX = 120;
    const MAX_BOX = 350;

    const fileHeight = selectedFiles.length > 0 ? FILE_ROW_HEIGHT : 0;
    
    // ignore small scrollHeight variations
    const textareaHeight = contentHeight > MIN_TEXTAREA + EXPANSION_THRESHOLD ? contentHeight : MIN_TEXTAREA;
    
    const totalNeeded = textareaHeight + fileHeight + TOOLBAR_HEIGHT;
    const minRequired = selectedFiles.length > 0 ? MIN_TEXTAREA + FILE_ROW_HEIGHT + TOOLBAR_HEIGHT : MIN_BOX;

    setBoxHeight(Math.min(Math.max(totalNeeded, minRequired), MAX_BOX));
  }, [inputText, selectedFiles]);

  const handleSend = () => {
    if (!canSend) return;

    // If in Cowork mode, use context's sendMessage
    if (isCowork && coworkContext) {
      // Extract uploaded image IDs for API
      const images: ChatImage[] = selectedFiles
        .filter(att => att.uploadedId && !att.uploading && !att.error)
        .map(att => ({ id: att.uploadedId!, name: att.file.name }));

      // Get attachments for UI display
      const attachments = selectedFiles.filter(att => att.uploadedId && !att.uploading && !att.error);

      coworkContext.sendMessage(
        inputText,
        images.length > 0 ? images : undefined,
        attachments.length > 0 ? attachments : undefined
      );
      setInputText('');
      setSelectedFiles([]);
      return;
    }

    // Otherwise use the prop callback
    if (!onSendMessage) return;

    // Determine mode to send:
    let modeToSend: string | undefined = undefined;

    if (activeMode === 'web') {
      modeToSend = searchMode;
    } else if (activeMode === 'agent') {
      modeToSend = 'agent';
    }

    onSendMessage(inputText, modeToSend, selectedFiles);
    
    // Reset input but keep activeMode and searchMode for continuous web searching
    setInputText('');
    setSelectedFiles([]);
    setIsSearchMenuOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFolderSelect = async () => {
    if (window.electronAPI?.selectFolder) {
      const folder = await window.electronAPI.selectFolder();
      if (folder) {
        if (coworkContext) {
          // Use context to connect folder (initializes OpenCode server)
          await coworkContext.connectFolder(folder.path, folder.name);
        } else {
          setLocalSelectedFolder(folder);
        }
      }
    }
  };

  const truncateFolderName = (name: string, maxLength: number = 15) => {
    if (name.length <= maxLength) return name;
    return name.slice(0, maxLength) + '...';
  };

  const clearFolder = () => {
    if (coworkContext) {
      coworkContext.disconnectFolder();
    } else {
      setLocalSelectedFolder(null);
    }
  };

  return (
    <div className="flex flex-col items-center w-full px-4">

      {!isChatMode && (
        <h1 className="
          font-segoe text-4xl md:text-5xl mb-8
          text-light-text-primary dark:text-white 
          transition-colors duration-200
          text-center z-0
        ">
          Welcome, mev
        </h1>
      )}

      <div className="relative w-full max-w-200 h-30">

        {/* --- POPUPS --- */}
        <PlusMenu
          isOpen={isPlusMenuOpen}
          onClose={() => setIsPlusMenuOpen(false)}
          onSelectMode={activateMode}
          onUpload={triggerFileUpload}
        />

        {isCowork && (
          <CoworkPlusMenu
            isOpen={isCoworkPlusMenuOpen}
            onClose={() => setIsCoworkPlusMenuOpen(false)}
            onUpload={() => {
              triggerFileUpload();
              setIsCoworkPlusMenuOpen(false);
            }}
            onSelectMcp={async (mcpId) => {
              setIsCoworkPlusMenuOpen(false);
              try {
                await connectMCP(mcpId);
                setSelectedMcp(mcpId);
              } catch (err) {
                console.error('[WelcomeInput] Failed to connect MCP:', err);
              }
            }}
            availableMcps={availableMcps}
          />
        )}

        <SearchModeMenu
          isOpen={isSearchMenuOpen}
          onClose={() => setIsSearchMenuOpen(false)}
          currentMode={searchMode}
          onSelect={setSearchMode}
        />

        {isAtMenuOpen && (
          <AtMentionsDropdown
            onSelect={activateMode}
            onClose={() => setIsAtMenuOpen(false)}
          />
        )}

        {/* Hidden File Input */}
        <input 
          type="file" 
          multiple 
          ref={fileInputRef} 
          onChange={handleFileUpload} 
          accept={isCowork ? "image/*" : undefined}
          className="hidden" 
        />

        {/* INPUT BUBBLE */}
        <div
          style={{ height: `${boxHeight}px` }}
          className={`
            absolute bottom-0 w-full rounded-[30px] z-10 flex flex-col overflow-hidden
            transition-all duration-100 ease-out
            bg-light-input dark:bg-dark-input
            ${!isDark ? 'border border-light-stroke/40' : ''} 
          `}
        >
          {/* Render Files Here */}
          {selectedFiles.length > 0 && (
            <div className="w-full overflow-hidden">
              <FileAttachmentRow 
                attachments={selectedFiles} 
                onRemove={removeFile} 
              />
            </div>
          )}


          <textarea
            ref={textareaRef}
            placeholder={activeMode ? "Ask anything..." : "Ask anything"}
            value={inputText}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            disabled={isResuming}
            style={{ paddingLeft: '24px' }}
            className="
              w-full flex-1 bg-transparent resize-none outline-none 
              pt-4 pr-6 pb-4 text-md font-family-satoshi
              placeholder-light-text-secondary dark:placeholder-dark-text-secondary
              text-light-text-primary dark:text-white
              no-scrollbar overflow-y-auto z-10
              transition-all duration-200
            "
          />

          <div className="
            absolute bottom-12.5 left-0 w-full h-5 z-20 pointer-events-none
            bg-linear-to-b from-transparent to-light-input dark:to-dark-input
          " />

          {/* BOTTOM SECTION: Footer Toolbar */}
          <div className="h-14 w-full flex items-center justify-between px-2.5 shrink-0 z-30 bg-light-input dark:bg-dark-input mb-1">

            {/* Left: Capsule or Plus Button */}
            <div className="flex items-center gap-2">
              {isCowork ? (
                <>
                  <CoworkCapsule
                    isDark={isDark}
                    mode={coworkMode}
                    onToggleMode={() => setCoworkMode(coworkMode === 'build' ? 'plan' : 'build')}
                    onTogglePlusMenu={() => setIsCoworkPlusMenuOpen(!isCoworkPlusMenuOpen)}
                    isPlusMenuOpen={isCoworkPlusMenuOpen}
                    selectedMcp={selectedMcp}
                    onRemoveMcp={async () => {
                      if (selectedMcp) {
                        try {
                          await disconnectMCP(selectedMcp);
                          setSelectedMcp(null);
                        } catch (err) {
                          console.error('[WelcomeInput] Failed to disconnect MCP:', err);
                        }
                      }
                    }}
                  />
                  
                  {/* Workspace Folder Button */}
                  <button 
                    onClick={handleFolderSelect}
                    className={`
                      flex items-center gap-2 px-3 py-2.5 rounded-full cursor-pointer transition-colors duration-200
                      bg-transparent
                      hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg
                    `}
                  >
                    <img 
                      src={isDark ? WorkspaceWhite : WorkspaceBlack} 
                      alt="Workspace" 
                      className="w-4 h-4" 
                    />
                    <span className="text-[#016fd6] font-medium text-sm">
                      {coworkContext?.isInitializing ? 'Connecting...' : selectedFolder ? truncateFolderName(selectedFolder.name) : 'Workspace'}
                    </span>
                    
                    {/* Clear button when folder is selected */}
                    {selectedFolder && (
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          clearFolder();
                        }}
                        className="ml-1 text-[#016fd6] hover:text-red-500 font-bold"
                      >
                        ×
                      </span>
                    )}
                  </button>
                </>
              ) : activeMode ? (
                <WebSearchCapsule
                  isDark={isDark}
                  isMenuOpen={isPlusMenuOpen}
                  currentSearchMode={searchMode}
                  activeMode={activeMode}
                  onToggleMenu={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                  onCloseMode={removeMode}
                  onToggleSearchMenu={() => setIsSearchMenuOpen(!isSearchMenuOpen)}
                />
              ) : (
                <button
                  onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                  className={`
                    w-10 h-10 rounded-full flex items-center justify-center
                    transition-all duration-200 cursor-pointer
                    hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg
                    ${isPlusMenuOpen ? (isDark ? 'bg-dark-circle-bg' : 'bg-[#E6FADE]') : ''}
                  `}
                >
                  <img
                    src={plusIcon}
                    alt="Add"
                    className={`w-5 h-5 transition-transform duration-200 ${isPlusMenuOpen ? 'rotate-45' : ''}`}
                  />
                </button>
              )}
            </div>

            {/* Right: Tools & Send */}
            <div className="flex items-center gap-1.25">

              <button
                className="
                w-10 h-10 rounded-full flex items-center justify-center
                transition-colors duration-200 cursor-pointer
                hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg"
              >
                <img src={micIcon} alt="Mic" className="w-5 h-5" />
              </button>

              <button
                onClick={handleSend}
                className={`
                w-10 h-10 rounded-full flex items-center justify-center
                transition-colors duration-200 active:scale-95
                ${sendButtonBg}
              `}>
                <img src={currentArrowIcon} alt="Send" className="w-5 h-5" />
              </button>

            </div>

          </div>

        </div>
      </div>
    </div>
  );
};

export default WelcomeInput;