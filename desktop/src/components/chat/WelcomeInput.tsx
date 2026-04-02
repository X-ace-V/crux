import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import api from '../../api/axiosClient';
import ModelWhite from '../../assets/model-white.svg';
import ModelBlack from '../../assets/model-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import SquareIcon from '../../assets/square.svg';
import CoworkCapsule from '../cowork/CoworkCapsule';
import CoworkPlusMenu from '../cowork/CoworkPlusMenu';
import ModelSelectMenu, { MODEL_PROVIDERS, displayModelName } from './ModelSelectMenu';
import type { Attachment } from '../../types/chat';
import FileAttachmentRow from '../uploads/FileAttachmentRow';
import WorkspaceWhite from '../../assets/workspace-white.svg';
import WorkspaceBlack from '../../assets/workspace-black.svg';
import WhatsAppIcon from '../../assets/whatsapp.svg';
import TelegramIcon from '../../assets/telegram.svg';
import DiscordIcon from '../../assets/discord.svg';
import { useCowork } from '../../context/CoworkContext';
import { useUser } from '../../context/UserContext';
import { uploadImage, fetchAvailableMCPs, connectMCP, disconnectMCP } from '../../api/coworkApi';
import type { ChatImage, MCPInfo } from '../../types/cowork';
import useIsMobile from '../../hooks/useIsMobile';
import AvatarBuddy from './AvatarBuddy';
import { getStoredAvatar } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';
import WhatsAppQRModal from '../settings/WhatsAppQRModal';
import TelegramQRModal from '../settings/TelegramQRModal';
import DiscordLinkModal from '../settings/DiscordLinkModal';

const MAX_FILES = 10;

// Module-level map: survives component unmount (e.g. navigating to Settings and back)
const sessionMcpMap = new Map<string, string>();

interface WelcomeInputProps {
  isChatMode?: boolean;
  externalFiles?: File[] | null;
  onExternalFilesProcessed?: () => void;
}

const WelcomeInput = ({ isChatMode = false, externalFiles, onExternalFilesProcessed }: WelcomeInputProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isMobile = useIsMobile();
  const { user } = useUser();
  const firstName = user?.name?.split(' ')[0] || 'there';
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auto-focus textarea on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // --- STATE ---
  const [inputText, setInputText] = useState('');
  const [boxHeight, setBoxHeight] = useState(120);

  // cowork mode
  const coworkContext = useCowork();
  const [localCoworkMode, setLocalCoworkMode] = useState<'build' | 'plan'>('build');
  const coworkMode = coworkContext?.coworkMode ?? localCoworkMode;
  const setCoworkMode = coworkContext?.setCoworkMode ?? setLocalCoworkMode;
  const isResuming = coworkContext?.isResuming ?? false;
  const isAgentWorking = coworkContext?.isAgentWorking ?? false;

  // Re-focus textarea when agent finishes
  const wasAgentWorkingRef = useRef(false);
  useEffect(() => {
    if (wasAgentWorkingRef.current && !isAgentWorking) {
      textareaRef.current?.focus();
    }
    wasAgentWorkingRef.current = isAgentWorking;
  }, [isAgentWorking]);
  const isLoading = coworkContext?.isLoading ?? false;
  const isCancelling = coworkContext?.isCancelling ?? false;
  const isBusy = isAgentWorking || isLoading;

  // File/Folder upload
  const [selectedFiles, setSelectedFiles] = useState<Attachment[]>([]);
  const [localSelectedFolder, setLocalSelectedFolder] = useState<{ path: string; name: string } | null>(null);

  // Available MCPs for cowork
  const [availableMcps, setAvailableMcps] = useState<MCPInfo[]>([]);
  const [selectedMcp, setSelectedMcpRaw] = useState<string | null>(null);
  const setSelectedMcp = useCallback((mcpId: string | null) => {
    setSelectedMcpRaw(mcpId);
    const sid = coworkContext?.sessionId;
    if (sid) {
      if (mcpId) sessionMcpMap.set(sid, mcpId);
      else sessionMcpMap.delete(sid);
    }
  }, [coworkContext?.sessionId]);
  const [isCoworkPlusMenuOpen, setIsCoworkPlusMenuOpen] = useState(false);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [showWhatsAppQR, setShowWhatsAppQR] = useState(false);
  const [showTelegramQR, setShowTelegramQR] = useState(false);
  const [showDiscordLink, setShowDiscordLink] = useState(false);
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [telegramLinked, setTelegramLinked] = useState(false);
  const [discordLinked, setDiscordLinked] = useState(false);

  // Avatar buddy
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarName | null>(() => getStoredAvatar());
  const [isTyping, setIsTyping] = useState(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const avatarState: AvatarState = isAgentWorking ? 'working' : (isTyping ? 'typing' : 'idle');

  // Re-read avatar selection when component mounts (covers Settings → Chat navigation)
  useEffect(() => {
    setSelectedAvatar(getStoredAvatar());
  }, []);

  // Cleanup typing timeout
  useEffect(() => {
    return () => { if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current); };
  }, []);

  // Toast state
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);

  // Use context for selectedModel (persisted + shared across components)
  const selectedModel = coworkContext?.selectedModel ?? null;
  const setSelectedModel = coworkContext?.setSelectedModel ?? (() => {});

  // Image generation model selection
  const selectedImageModel = coworkContext?.selectedImageModel ?? null;
  const setSelectedImageModel = coworkContext?.setSelectedImageModel ?? (() => {});

  // Compute available provider IDs (only providers with saved keys)
  const availableProviderIds = coworkContext?.availableProviders
    ?.filter((p) => p.hasKey)
    .map((p) => p.id);

  // Use context folder state if available
  const selectedFolder = coworkContext?.folderPath
    ? { path: coworkContext.folderPath, name: coworkContext.folderName || 'Workspace' }
    : localSelectedFolder;



  const hasUploadingFiles = selectedFiles.some(f => f.uploading);
  const hasReadyFiles = selectedFiles.some(f => !f.uploading && !f.error && f.uploadedId);
  const canSend = (inputText.trim().length > 0 || hasReadyFiles) && !hasUploadingFiles && !isResuming;

  // Fetch available MCPs
  const loadAvailableMcps = useCallback(async () => {
    try {
      const mcps = await fetchAvailableMCPs();
      setAvailableMcps(mcps);
    } catch (err) {
      console.error('[WelcomeInput] Failed to load MCPs:', err);
    }
  }, []);

  const loadChannelStatus = useCallback(async () => {
    try {
      const { data } = await api.get('/channels/status');
      setWhatsappConnected(data.whatsapp?.connected ?? false);

      // Check user link status for bot-token channels (always online on server)
      try {
        const { data: tgData } = await api.get('/channels/telegram/link/me');
        setTelegramLinked(tgData.linked ?? false);
      } catch { /* non-critical */ }

      try {
        const { data: dcData } = await api.get('/channels/discord/link/me');
        setDiscordLinked(dcData.linked ?? false);
      } catch { /* non-critical */ }
    } catch {
      // non-critical
    }
  }, []);

  useEffect(() => {
    loadAvailableMcps();
    loadChannelStatus();
  }, [loadAvailableMcps, loadChannelStatus]);

  // Restore per-session MCP selection (new chats start clean)
  const sessionId = coworkContext?.sessionId;
  useEffect(() => {
    setSelectedMcpRaw(sessionId ? sessionMcpMap.get(sessionId) ?? null : null);
  }, [sessionId]);

  // Refresh MCPs whenever the plus menu opens (availability may have changed)
  useEffect(() => {
    if (isCoworkPlusMenuOpen) loadAvailableMcps();
  }, [isCoworkPlusMenuOpen, loadAvailableMcps]);

  // --- ICONS LOGIC ---
  const modelIcon = isDark ? ModelWhite : ModelBlack;

  let currentArrowIcon;
  if (isDark) {
    currentArrowIcon = canSend ? UpArrowBlack : UpArrowWhite;
  } else {
    currentArrowIcon = UpArrowBlack;
  }

  let sendButtonBg;
  if (isDark) {
    sendButtonBg = canSend ? 'bg-accent-dark' : 'bg-dark-circle-bg';
  } else {
    sendButtonBg = canSend ? 'bg-accent' : 'bg-accent-tint';
  }

  // --- HANDLERS ---
  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    // Avatar typing detection — active while user is pressing keys
    if (!isAgentWorking) {
      setIsTyping(true);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => setIsTyping(false), 800);
    }
  };

  // Sandbox mode = no folder connected
  const isSandboxMode = !coworkContext?.folderPath;

  // Check if media analysis is available (Google or OpenRouter key exists)
  const hasMediaAnalysis = availableProviderIds?.some(
    (id) => id === 'google' || id === 'openrouter'
  ) ?? false;

  const processFiles = useCallback(async (files: File[]) => {
    for (const file of files) {
      // Check limit before adding
      const currentCount = selectedFiles.length;
      if (currentCount >= MAX_FILES) {
        showToast(`Maximum ${MAX_FILES} files allowed`, 'error');
        break;
      }

      const attachmentId = Math.random().toString(36).substring(7);

      // Allow media files (video/audio) if media analysis is available
      const isMediaFile = file.type.startsWith('video/') || file.type.startsWith('audio/');

      // In folder mode, only allow images + media (if media analysis available)
      if (!isSandboxMode && !file.type.startsWith('image/') && !(isMediaFile && hasMediaAnalysis)) {
        console.warn('[Upload] Skipping file (folder mode, no media analysis):', file.name);
        continue;
      }

      // Block media files if no Google/OpenRouter key
      if (isMediaFile && !hasMediaAnalysis) {
        showToast('Video/audio analysis requires a Google or OpenRouter API key', 'error');
        continue;
      }

      // Enforce file size limits for media files
      const isVideoFile = file.type.startsWith('video/');
      const isAudioFile = file.type.startsWith('audio/');
      const MAX_VIDEO_SIZE = 30 * 1024 * 1024; // 30MB
      const MAX_AUDIO_SIZE = 10 * 1024 * 1024; // 10MB

      if (isVideoFile && file.size > MAX_VIDEO_SIZE) {
        showToast(`Video file too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max: 30MB`, 'error');
        continue;
      }
      if (isAudioFile && file.size > MAX_AUDIO_SIZE) {
        showToast(`Audio file too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max: 10MB`, 'error');
        continue;
      }

      // Add with uploading state
      setSelectedFiles(prev => {
        if (prev.length >= MAX_FILES) return prev;
        return [...prev, { id: attachmentId, file, uploading: true }];
      });

      // Upload to backend (pass sessionId for sandbox mode)
      try {
        const result = await uploadImage(file, coworkContext?.sessionId || undefined);

        // Update with uploadedId
        setSelectedFiles(prev => prev.map(att =>
          att.id === attachmentId
            ? { ...att, uploading: false, uploadedId: result.id }
            : att
        ));
        console.log('[Upload] Success:', file.name, '→', result.id);
      } catch (err: any) {
        // Extract error message from backend response if available
        const serverMsg = err?.response?.data?.error;
        const errorMsg = serverMsg || 'Upload failed';

        // Show toast for upload errors
        showToast(errorMsg, 'error');

        // Mark as error and remove from list (file never uploaded)
        setSelectedFiles(prev => prev.filter(att => att.id !== attachmentId));
        console.error('[Upload] Failed:', file.name, errorMsg);
      }
    }
  }, [isSandboxMode, hasMediaAnalysis, coworkContext?.sessionId, selectedFiles.length, showToast]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    // Reset input so same file can be selected again
    if (fileInputRef.current) fileInputRef.current.value = '';
    processFiles(files);
  };

  // Process externally dropped files (from ChatPage drag-and-drop)
  useEffect(() => {
    if (externalFiles && externalFiles.length > 0) {
      processFiles(externalFiles);
      onExternalFilesProcessed?.();
    }
  }, [externalFiles, processFiles, onExternalFilesProcessed]);

  const removeFile = (id: string) => {
    setSelectedFiles(prev => prev.filter(f => f.id !== id));
  };

  // Clipboard paste — intercept image pastes
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      processFiles(pastedImages);
    }
  }, [processFiles]);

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

    if (coworkContext) {
      // Extract uploaded image IDs for API
      const images: ChatImage[] = selectedFiles
        .filter(att => att.uploadedId && !att.uploading && !att.error)
        .map(att => ({ id: att.uploadedId!, name: att.file?.name || att.name || att.id }));

      // Get attachments for UI display
      const attachments = selectedFiles.filter(att => att.uploadedId && !att.uploading && !att.error);

      coworkContext.sendMessage(
        inputText,
        images.length > 0 ? images : undefined,
        attachments.length > 0 ? attachments : undefined,
        selectedMcp || undefined
      );
      setInputText('');
      setSelectedFiles([]);
      setIsTyping(false);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      textareaRef.current?.focus();
      return;
    }
  };

  const handleStop = () => {
    console.log('[WelcomeInput] Stop clicked, isAgentWorking:', isAgentWorking, 'isCancelling:', isCancelling);
    coworkContext?.cancelGeneration();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isBusy) handleSend();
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
    <div className={`flex flex-col items-center w-full px-4 ${isMobile && !isChatMode ? 'h-full' : ''}`}>

      {!isChatMode && (
        isMobile ? (
          <div className="flex-1 flex items-center justify-center">
            <h1 className="font-segoe text-3xl text-light-text-primary dark:text-white transition-colors duration-200 text-center z-0">
              Welcome, {firstName}
            </h1>
          </div>
        ) : (
          <h1 className="font-segoe mb-8 text-4xl md:text-5xl text-light-text-primary dark:text-white transition-colors duration-200 text-center z-0">
            Welcome, {firstName}
          </h1>
        )
      )}

      <div className={`relative w-full h-30 ${isMobile ? '' : 'max-w-200'}`}>

        {/* --- Menus: inside relative container for absolute positioning on desktop --- */}
        <CoworkPlusMenu
          isOpen={isCoworkPlusMenuOpen}
          onClose={() => setIsCoworkPlusMenuOpen(false)}
          onUpload={() => {
            triggerFileUpload();
            setIsCoworkPlusMenuOpen(false);
          }}
          onSelectMcp={(mcpId) => {
            setIsCoworkPlusMenuOpen(false);
            setSelectedMcp(mcpId);
            connectMCP(mcpId, undefined, undefined, sessionId || undefined).catch((err) => {
              console.error('[WelcomeInput] Failed to connect MCP:', err);
              setSelectedMcp(null);
            });
          }}
          availableMcps={availableMcps}
        />

        <ModelSelectMenu
          isOpen={isModelMenuOpen}
          onClose={() => setIsModelMenuOpen(false)}
          onSelectModel={(selection) => setSelectedModel(selection)}
          selectedModel={selectedModel}
          availableProviderIds={availableProviderIds}
          selectedImageModel={selectedImageModel}
          onSelectImageModel={setSelectedImageModel}
        />

        {/* Hidden File Input */}
        <input
          type="file"
          multiple
          ref={fileInputRef}
          onChange={handleFileUpload}
          accept={isSandboxMode ? undefined : (hasMediaAnalysis ? 'image/*,video/*,audio/*' : 'image/*')}
          className="hidden"
        />

        {/* AVATAR BUDDY — sits on top of input bubble */}
        {selectedAvatar && (
          <div
            className="absolute w-full px-8 z-20"
            style={{ bottom: `${boxHeight}px` }}
          >
            <AvatarBuddy avatarName={selectedAvatar} state={avatarState} />
          </div>
        )}

        {/* INPUT BUBBLE */}
        <div
          style={{ height: `${boxHeight}px` }}
          className={`
            absolute bottom-0 w-full rounded-[30px] z-10 flex flex-col overflow-hidden
            transition-all duration-100 ease-out
            bg-light-input dark:bg-dark-input
            ${!isDark ? 'border border-accent/40' : ''}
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
            placeholder="Ask anything"
            value={inputText}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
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

            {/* Left side */}
            <div className="flex items-center gap-2">
              {isMobile ? (
                /* Mobile: standalone + button */
                <button
                  onClick={() => setIsCoworkPlusMenuOpen(!isCoworkPlusMenuOpen)}
                  className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition-colors duration-200 hover:bg-accent-tint dark:hover:bg-accent-dark-tint"
                >
                  <span className="text-xl leading-none text-light-text-primary dark:text-white">+</span>
                </button>
              ) : (
                /* Desktop: CoworkCapsule + Workspace */
                <>
                  <CoworkCapsule
                    isDark={isDark}
                    mode={coworkMode}
                    onToggleMode={() => setCoworkMode(coworkMode === 'build' ? 'plan' : 'build')}
                    onTogglePlusMenu={() => setIsCoworkPlusMenuOpen(!isCoworkPlusMenuOpen)}
                    isPlusMenuOpen={isCoworkPlusMenuOpen}
                    selectedMcp={selectedMcp}
                    onRemoveMcp={() => {
                      if (selectedMcp) {
                        disconnectMCP(selectedMcp, sessionId || undefined, true).catch((err) => {
                          console.error('[WelcomeInput] Failed to disconnect MCP:', err);
                        });
                      }
                      setSelectedMcp(null);
                    }}
                  />

                  {/* Workspace Folder Button */}
                  <button
                    onClick={handleFolderSelect}
                    className={`
                      flex items-center gap-2 px-3 py-2.5 rounded-full cursor-pointer transition-colors duration-200
                      bg-transparent
                      hover:bg-accent-tint dark:hover:bg-accent-dark-tint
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
              )}
            </div>

            {/* Right: Tools & Send */}
            <div className="flex items-center gap-1.25">

              {selectedModel ? (
                <div className="relative group">
                  <button
                    onClick={() => setIsModelMenuOpen(!isModelMenuOpen)}
                    className="flex items-center justify-center w-10 h-10 rounded-full cursor-pointer transition-opacity duration-200 hover:opacity-70"
                    title={displayModelName(selectedModel.modelName)}
                  >
                    <img
                      src={isDark
                        ? MODEL_PROVIDERS.find(p => p.id === selectedModel.providerId)?.darkIcon
                        : MODEL_PROVIDERS.find(p => p.id === selectedModel.providerId)?.lightIcon
                      }
                      alt={selectedModel.modelName}
                      className="w-5 h-5"
                    />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setIsModelMenuOpen(!isModelMenuOpen)}
                  className="
                  w-10 h-10 rounded-full flex items-center justify-center
                  transition-colors duration-200 cursor-pointer
                  hover:bg-accent-tint dark:hover:bg-accent-dark-tint"
                >
                  <img src={modelIcon} alt="Model" className="w-5 h-5" />
                </button>
              )}

              {isBusy ? (
                <button
                  onClick={handleStop}
                  disabled={isCancelling}
                  className={`
                    w-10 h-10 rounded-full flex items-center justify-center
                    transition-colors duration-200 active:scale-95
                    ${isCancelling ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                    ${isDark ? 'bg-white' : 'bg-accent'}
                  `}
                >
                  <img src={SquareIcon} alt="Stop" className="w-3 h-3" />
                </button>
              ) : (
                <button
                  onClick={handleSend}
                  className={`
                    w-10 h-10 rounded-full flex items-center justify-center
                    transition-colors duration-200 active:scale-95
                    ${sendButtonBg}
                  `}
                >
                  <img src={currentArrowIcon} alt="Send" className="w-5 h-5" />
                </button>
              )}

            </div>

          </div>

        </div>
      </div>

      {/* Channel buttons – only on welcome screen when not connected/linked, hidden on mobile */}
      {!isChatMode && !isMobile && (!whatsappConnected || !telegramLinked || !discordLinked) && (
        <div className="flex items-center justify-center gap-2.5 mt-3 z-10">
          {!whatsappConnected && (
            <button
              onClick={() => setShowWhatsAppQR(true)}
              className={`
                flex items-center justify-center gap-1.5 px-3 py-1.5 min-w-27.5 rounded-md cursor-pointer
                transition-colors duration-200 bg-transparent
                ${isDark
                  ? 'border border-white/15 hover:border-white/30 text-white'
                  : 'border border-black/15 hover:border-black/30 text-light-text-primary'
                }
              `}
            >
              <img src={WhatsAppIcon} alt="WhatsApp" className="w-4 h-4" />
              <span className="text-xs font-medium">Whatsapp</span>
            </button>
          )}
          {!telegramLinked && (
            <button
              onClick={() => setShowTelegramQR(true)}
              className={`
                flex items-center justify-center gap-1.5 px-3 py-1.5 min-w-27.5 rounded-md cursor-pointer
                transition-colors duration-200 bg-transparent
                ${isDark
                  ? 'border border-white/15 hover:border-white/30 text-white'
                  : 'border border-black/15 hover:border-black/30 text-light-text-primary'
                }
              `}
            >
              <img src={TelegramIcon} alt="Telegram" className="w-4 h-4" />
              <span className="text-xs font-medium">Telegram</span>
            </button>
          )}
          {!discordLinked && (
            <button
              onClick={() => setShowDiscordLink(true)}
              className={`
                flex items-center justify-center gap-1.5 px-3 py-1.5 min-w-27.5 rounded-md cursor-pointer
                transition-colors duration-200 bg-transparent
                ${isDark
                  ? 'border border-white/15 hover:border-white/30 text-white'
                  : 'border border-black/15 hover:border-black/30 text-light-text-primary'
                }
              `}
            >
              <img src={DiscordIcon} alt="Discord" className="w-4 h-4" />
              <span className="text-xs font-medium">Discord</span>
            </button>
          )}
        </div>
      )}

      {/* QR Modals – portaled to body to avoid stacking context issues */}
      {createPortal(
        <WhatsAppQRModal
          isOpen={showWhatsAppQR}
          onClose={() => setShowWhatsAppQR(false)}
          onConnected={() => {
            setWhatsappConnected(true);
            setShowWhatsAppQR(false);
            showToast("Connected");
          }}
        />,
        document.body
      )}
      {createPortal(
        <TelegramQRModal
          isOpen={showTelegramQR}
          onClose={() => setShowTelegramQR(false)}
          onConnected={() => {
            setTelegramLinked(true);
            setShowTelegramQR(false);
            showToast("Connected");
          }}
        />,
        document.body
      )}
      {createPortal(
        <DiscordLinkModal
          isOpen={showDiscordLink}
          onClose={() => setShowDiscordLink(false)}
          onConnected={() => {
            setDiscordLinked(true);
            setShowDiscordLink(false);
            showToast("Connected");
          }}
        />,
        document.body
      )}
      {toast && createPortal(
        <div className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-lg border shadow-lg animate-fade-in ${
          toast.type === 'success'
            ? 'border-green-500 bg-green-500/10 text-green-500'
            : 'border-red-500 bg-red-500/10 text-red-500'
        }`}>
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            {toast.type === 'success'
              ? <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              : <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            }
          </svg>
          <span className="text-xs font-medium font-family-satoshi">{toast.message}</span>
          <button
            onClick={() => { setToast(null); if (toastTimer.current) clearTimeout(toastTimer.current); }}
            className="ml-2 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>,
        document.body
      )}

    </div>
  );
};

export default WelcomeInput;
