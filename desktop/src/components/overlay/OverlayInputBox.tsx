import { useState, useRef, useCallback, useEffect } from 'react';
import { useCowork } from '../../context/CoworkContext';
import { useDraggable } from '../../hooks/useDraggable';
import { useScreenStream } from '../../hooks/useScreenStream';
import { useSpeechToText } from '../../hooks/useSpeechToText';
import { MODEL_PROVIDERS } from '../chat/ModelSelectMenu';
import { uploadImage } from '../../api/coworkApi';
import type { ChatImage } from '../../types/cowork';
import type { Attachment } from '../../types/chat';

import PlusWhite from '../../assets/plus-white.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import SquareIcon from '../../assets/square.svg';
import EnterIcon from '../../assets/enter.svg';
import MicWhite from '../../assets/mic-white.svg';

import OverlayPlusMenu from './OverlayPlusMenu';
import OverlayModelMenu from './OverlayModelMenu';
import OverlayFileMenu from './OverlayFileMenu';
import OverlaySettingsBar from './OverlaySettingsBar';
import AvatarBuddy from '../chat/AvatarBuddy';
import { getStoredAvatar } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';

interface OverlayInputBoxProps {
  showResponseBox: boolean;
  onToggleResponseBox: () => void;
  onSwitchToDesktop: () => void;
}

const MIN_BOX_H = 48;
const MAX_BOX_H = 200;

// Provider brand colors for the revolving arc
const PROVIDER_ARC_COLORS: Record<string, string | string[]> = {
  openai: '#FFFFFF',
  anthropic: '#D97757',
  google: ['#F14336', '#FBBB00', '#28B446', '#518EF8'],
  grok: '#736CD3',
  groq: '#f3f3ee',
  openrouter: '#7375f2',
};

function getArcBackground(providerId: string | undefined): string {
  const colors = providerId ? PROVIDER_ARC_COLORS[providerId] : undefined;
  if (!colors) {
    // Fallback: white
    return `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, rgba(255,255,255,0) 280deg, rgba(255,255,255,0.7) 310deg, rgba(255,255,255,0.9) 330deg, rgba(255,255,255,0.7) 350deg, transparent 360deg)`;
  }
  if (Array.isArray(colors)) {
    // Google: 4-color segments in the arc
    return `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, ${colors[0]} 280deg, ${colors[1]} 300deg, ${colors[2]} 320deg, ${colors[3]} 340deg, transparent 360deg)`;
  }
  // Single color with opacity fade
  return `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, ${colors}00 280deg, ${colors}B3 310deg, ${colors}E6 330deg, ${colors}B3 350deg, transparent 360deg)`;
}

const OverlayInputBox = ({ showResponseBox, onToggleResponseBox, onSwitchToDesktop }: OverlayInputBoxProps) => {
  const {
    isAgentWorking,
    isLoading,
    isCancelling,
    thinkingSteps,
    toolEvents,
    sendMessage,
    cancelGeneration,
    selectedModel,
    setSelectedModel,
    selectedImageModel,
    setSelectedImageModel,
    availableProviders,
    sessionId,
    messages,
  } = useCowork();

  const [inputText, setInputText] = useState('');
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const dialogOpenRef = useRef(false);
  const [boxHeight, setBoxHeight] = useState(MIN_BOX_H);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<Attachment[]>([]);
  const [isFileMenuOpen, setIsFileMenuOpen] = useState(false);
  const fileIndicatorRef = useRef<HTMLDivElement>(null);
  const [isSending, setIsSending] = useState(false);
  const [folderStatus, setFolderStatus] = useState<string | null>(null);
  const [isScreenViewing, setIsScreenViewing] = useState(false);
  const [isMicActive, setIsMicActive] = useState(false);
  const isMicActiveRef = useRef(false); // sync guard for async voice callbacks

  // Avatar buddy
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarName | null>(() => getStoredAvatar());
  const [isTyping, setIsTypingState] = useState(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avatarState: AvatarState = isAgentWorking ? 'working' : (isTyping ? 'typing' : 'idle');

  useEffect(() => { setSelectedAvatar(getStoredAvatar()); }, []);
  useEffect(() => { return () => { if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current); }; }, []);

  // Continuous screen stream hook
  const { latestFrameRef, startStream, stopStream } = useScreenStream();

  const { position, onMouseDown, elementRef } = useDraggable({
    initialPosition: {
      x: Math.max(8, (window.screen.availWidth || window.innerWidth) / 2 - 260),
      y: 50,
    },
  });

  // Is the input box in the top half of the screen?
  const isTopHalf = position.y < window.innerHeight / 2;

  // Menus open downward when box is in top half, upward when in bottom half
  const menuDirection: 'above' | 'below' = isTopHalf ? 'below' : 'above';

  // Derive visual state
  const hasRunningToolEvents = toolEvents.some(e => e.status === 'running');
  const hasThinkingSteps = thinkingSteps.length > 0;
  const isBusy = isAgentWorking || isLoading || isSending;
  const isIdle = !isBusy;
  const isWaiting = isBusy && !hasThinkingSteps && !hasRunningToolEvents;
  const isActive = isBusy && (hasThinkingSteps || hasRunningToolEvents);

  // Voice auto-send: when user stops speaking for ~1.5s, fire this
  const handleVoiceSend = useCallback(async (voiceText: string) => {
    // Ref check: if mic was stopped before this callback fires, discard
    if (!isMicActiveRef.current) return;
    if (isBusy || !voiceText.trim()) return;

    const images: ChatImage[] = [];

    // Attach screen if viewing
    if (isScreenViewing) {
      try {
        const dataUrl = latestFrameRef.current || await window.electronAPI?.captureScreen?.();
        if (dataUrl && dataUrl.startsWith('data:image')) {
          const base64 = dataUrl.split(',')[1];
          const byteString = atob(base64);
          const bytes = new Uint8Array(byteString.length);
          for (let i = 0; i < byteString.length; i++) {
            bytes[i] = byteString.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: 'image/jpeg' });
          if (blob.size > 0) {
            const file = new File([blob], `screen-${Date.now()}.jpg`, { type: 'image/jpeg' });
            const currentSessionId = sessionId || crypto.randomUUID();
            const uploadResult = await uploadImage(file, currentSessionId);
            if (uploadResult?.id) {
              images.push({ id: uploadResult.id, name: file.name });
            }
          }
        }
      } catch (err) {
        console.error('[ScreenView] Capture failed:', err);
      }
    }

    setIsSending(true);
    sendMessage(
      voiceText.trim(),
      images.length > 0 ? images : undefined,
      undefined
    );
    setInputText('');
    setBoxHeight(MIN_BOX_H);
  }, [isBusy, isScreenViewing, latestFrameRef, sessionId, sendMessage]);

  // Speech-to-text hook — auto-sends after silence (local Whisper, no provider dependency)
  const { transcript, interimText, clearTranscript, startListening, stopListening } = useSpeechToText({
    onUtteranceEnd: handleVoiceSend,
    silenceTimeout: 800,
  });

  // Status text for active state
  let statusText = '';
  if (isActive) {
    const runningTool = [...toolEvents].reverse().find(e => e.status === 'running');
    if (runningTool) {
      statusText = `Using Tool : ${runningTool.tool}`;
    } else if (hasThinkingSteps) {
      const lastStep = thinkingSteps[thinkingSteps.length - 1];
      statusText = `Reasoning : ${lastStep.title || 'Thinking...'}`;
    }
  }

  // Provider icon for selected model
  const providerData = selectedModel
    ? MODEL_PROVIDERS.find(p => p.id === selectedModel.providerId)
    : null;
  const providerIcon = providerData ? providerData.darkIcon : null;

  const availableProviderIds = availableProviders?.filter(p => p.hasKey).map(p => p.id);

  const hasVoiceContent = isMicActive && transcript.trim().length > 0;
  const canSend = (inputText.trim().length > 0 || hasVoiceContent) && !isBusy;

  // --- Auto-focus textarea on mount and when agent finishes ---
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const wasAgentWorkingRef = useRef(false);
  useEffect(() => {
    if (wasAgentWorkingRef.current && !isAgentWorking) {
      textareaRef.current?.focus();
    }
    wasAgentWorkingRef.current = isAgentWorking;
  }, [isAgentWorking]);

  // --- Auto-resize textarea ---
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    // Temporarily collapse to measure true content height
    // (items-stretch makes scrollHeight report container height otherwise)
    const prevHeight = textarea.style.height;
    const prevAlignSelf = textarea.style.alignSelf;
    textarea.style.height = 'auto';
    textarea.style.alignSelf = 'start';
    const scrollH = textarea.scrollHeight;
    textarea.style.height = prevHeight;
    textarea.style.alignSelf = prevAlignSelf;

    const needed = Math.max(MIN_BOX_H, Math.min(scrollH + 20, MAX_BOX_H));
    setBoxHeight(needed);
  }, [inputText]);

  const handleSend = useCallback(async () => {
    if (!canSend) return;

    const images: ChatImage[] = selectedFiles
      .filter(att => att.uploadedId && !att.uploading && !att.error)
      .map(att => ({ id: att.uploadedId!, name: att.file?.name || att.name || att.id }));

    const attachments = selectedFiles.filter(att => att.uploadedId && !att.uploading && !att.error);

    // If screen viewing is active, use the latest frame from the continuous stream
    if (isScreenViewing) {
      try {
        // Prefer latest frame from continuous stream; fall back to one-shot capture
        const dataUrl = latestFrameRef.current || await window.electronAPI?.captureScreen?.();
        if (dataUrl && dataUrl.startsWith('data:image')) {
          const base64 = dataUrl.split(',')[1];
          const byteString = atob(base64);
          const bytes = new Uint8Array(byteString.length);
          for (let i = 0; i < byteString.length; i++) {
            bytes[i] = byteString.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: 'image/jpeg' });
          if (blob.size > 0) {
            const file = new File([blob], `screen-${Date.now()}.jpg`, { type: 'image/jpeg' });
            const currentSessionId = sessionId || crypto.randomUUID();
            const uploadResult = await uploadImage(file, currentSessionId);
            if (uploadResult?.id) {
              images.push({ id: uploadResult.id, name: file.name });
            }
          }
        }
      } catch (err) {
        console.error('[ScreenView] Capture failed:', err);
      }
    }

    // Build final message text — use voice transcript if no typed text
    let finalText = inputText;
    if (isMicActive && transcript.trim()) {
      if (inputText.trim()) {
        finalText = `[Voice context]: ${transcript.trim()}\n\n${inputText}`;
      } else {
        finalText = transcript.trim();
      }
      clearTranscript();
    }

    setIsSending(true);
    sendMessage(
      finalText,
      images.length > 0 ? images : undefined,
      attachments.length > 0 ? attachments : undefined
    );
    setInputText('');
    setSelectedFiles([]);
    setIsTypingState(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    setBoxHeight(MIN_BOX_H);
    textareaRef.current?.focus();
  }, [canSend, inputText, selectedFiles, sendMessage, isScreenViewing, sessionId, isMicActive, transcript, clearTranscript, latestFrameRef]);

  const handleStop = () => {
    cancelGeneration();
    // Halt mic and arc so everything stops cleanly
    if (isMicActive) {
      isMicActiveRef.current = false; // sync ref immediately — blocks pending voice sends
      stopListening();
      setIsMicActive(false);
    }
    setIsSending(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isAgentWorking) handleSend();
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    if (fileInputRef.current) fileInputRef.current.value = '';

    for (const file of files) {
      const attachmentId = Math.random().toString(36).substring(7);
      setSelectedFiles(prev => [...prev, { id: attachmentId, file, uploading: true }]);

      try {
        const result = await uploadImage(file, sessionId || undefined);
        setSelectedFiles(prev => prev.map(att =>
          att.id === attachmentId ? { ...att, uploading: false, uploadedId: result.id } : att
        ));
      } catch {
        setSelectedFiles(prev => prev.map(att =>
          att.id === attachmentId ? { ...att, uploading: false, error: 'Upload failed' } : att
        ));
      }
    }
  };

  const removeFile = (id: string) => {
    setSelectedFiles(prev => {
      const updated = prev.filter(f => f.id !== id);
      if (updated.length === 0) setIsFileMenuOpen(false);
      return updated;
    });
  };

  // Clear local isSending once backend state takes over (isAgentWorking=true)
  // or when agent finishes (isAgentWorking goes back to false after being true)
  useEffect(() => {
    if (isSending) {
      setIsSending(false);
    }
  }, [isAgentWorking]);

  // --- Screen viewing mode: start/stop continuous capture ---
  const handleToggleScreenViewing = useCallback(() => {
    setIsScreenViewing(prev => {
      const next = !prev;
      if (next) {
        startStream();
      } else {
        stopStream();
        // Also stop mic when Vw is turned off
        if (isMicActive) {
          isMicActiveRef.current = false; // sync ref immediately
          stopListening();
          setIsMicActive(false);
          setIsSending(false);
        }
      }
      return next;
    });
  }, [startStream, stopStream, isMicActive, stopListening]);

  // --- Mic toggle: start/stop speech recognition ---
  const handleToggleMic = useCallback(() => {
    setIsMicActive(prev => {
      const next = !prev;
      isMicActiveRef.current = next; // sync ref immediately
      if (next) {
        startListening();
      } else {
        stopListening();
        setIsSending(false);
      }
      return next;
    });
  }, [startListening, stopListening]);

  const showArc = isSending || isWaiting || isActive;

  const plusIcon = PlusWhite;

  // Compute top position: if in bottom half, the box grows upward (anchor bottom edge)
  // if in top half, grows downward (anchor top edge, normal flow)
  const containerStyle: React.CSSProperties = {
    position: 'fixed',
    left: position.x,
    zIndex: (isPlusMenuOpen || isModelMenuOpen || isFileMenuOpen) ? 10001 : 9999,
    width: 520,
  };

  if (isTopHalf) {
    // Anchor to top edge, grow downward
    containerStyle.top = position.y;
  } else {
    // Anchor to bottom edge, grow upward
    // position.y is the "top" from drag. Pin the bottom of the MIN_BOX_H pill.
    // When box grows taller, it should grow upward.
    containerStyle.top = position.y - (boxHeight - MIN_BOX_H);
  }

  return (
    <div
      ref={elementRef}
      onMouseDown={onMouseDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => { if (!dialogOpenRef.current) setIsHovered(false); }}
      style={containerStyle}
      className="cursor-move flex flex-col items-center"
    >
      {/* Settings bar — overlaps above the pill (bottom-half case) */}
      {!isTopHalf && isHovered && (
        <div className="w-full flex justify-center -mb-3.5 relative z-0">
          <OverlaySettingsBar
            isVisible={true}
            showResponseBox={showResponseBox}
            onToggleResponseBox={onToggleResponseBox}
            onSwitchToDesktop={onSwitchToDesktop}
            onFolderStatus={setFolderStatus}
            isScreenViewing={isScreenViewing}
            onToggleScreenViewing={handleToggleScreenViewing}
            hasMessages={messages.length > 0}
            position="above"
            onDialogChange={(open) => { dialogOpenRef.current = open; }}
          />
        </div>
      )}

      {/* File attachment indicator (above pill) */}
      {selectedFiles.length > 0 && isIdle && (
        <div ref={fileIndicatorRef} className="flex items-center gap-1.5 px-3 mb-1 self-start group">
          <img src={EnterIcon} alt="" className="w-3.5 h-3.5" style={{ filter: 'brightness(0) saturate(100%) invert(55%)' }} />

          {selectedFiles.length === 1 ? (
            /* Single file: show name + X on hover */
            <>
              <span className="text-xs font-family-satoshi" style={{ color: '#808080' }}>
                1 file attached
              </span>
              <button
                onClick={() => removeFile(selectedFiles[0].id)}
                className="w-4 h-4 flex items-center justify-center rounded-full cursor-pointer
                  opacity-0 group-hover:opacity-70 hover:opacity-100! transition-opacity"
              >
                <img src={PlusWhite} alt="Remove" className="w-2.5 h-2.5 rotate-45" />
              </button>
            </>
          ) : (
            /* Multiple files: clickable to open file menu */
            <button
              onClick={() => setIsFileMenuOpen(!isFileMenuOpen)}
              className="text-xs font-family-satoshi cursor-pointer hover:underline transition-colors"
              style={{ color: '#808080' }}
            >
              {selectedFiles.length} files attached
            </button>
          )}
        </div>
      )}

      {/* Avatar buddy — sits on top of overlay pill */}
      {selectedAvatar && (
        <div className="w-full px-6 mb-0">
          <AvatarBuddy avatarName={selectedAvatar} state={avatarState} />
        </div>
      )}

      {/* Input pill wrapper */}
      <div className="relative z-10 w-full">
        {/* Revolving arc track (waiting + active states) */}
        {showArc && (
          <div
            className={`absolute -inset-[1.5px] rounded-[27.5px] overlay-arc-track ${selectedModel?.providerId === 'google' ? 'google' : ''}`}
            style={{ background: getArcBackground(selectedModel?.providerId) }}
          />
        )}

        {/* Main input pill */}
        <div
          style={{ height: isIdle ? boxHeight : MIN_BOX_H }}
          className={`
            relative z-10 w-full rounded-[26px] flex flex-col overflow-hidden
            backdrop-blur-xl bg-black/50
            border border-white/15
            transition-[height] duration-100 ease-out
          `}
        >
          {/* Input row */}
          <div className="flex items-stretch gap-2 px-2 py-2 flex-1 min-h-0">
            {/* Plus button (idle only) */}
            {isIdle && (
              <button
                ref={plusBtnRef}
                onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                className="w-7 h-7 flex items-center justify-center rounded-full cursor-pointer shrink-0 mt-0.5 self-start
                  hover:bg-white/15 transition-colors"
              >
                <img src={plusIcon} alt="Plus" className="w-4 h-4" />
              </button>
            )}

            {/* Textarea / Status text */}
            {folderStatus ? (
              <div className="flex-1 text-xs font-family-satoshi text-white/70 truncate px-1 leading-7">
                {folderStatus}
              </div>
            ) : isIdle ? (
              <textarea
                ref={textareaRef}
                placeholder={isMicActive ? (interimText || transcript.slice(-60) || '🎙 Listening...') : 'Ask anything'}
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                  if (!isAgentWorking) {
                    setIsTypingState(true);
                    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                    typingTimeoutRef.current = setTimeout(() => setIsTypingState(false), 800);
                  }
                }}
                onKeyDown={handleKeyDown}
                rows={1}
                className="
                  flex-1 bg-transparent resize-none outline-none
                  text-sm font-family-satoshi
                  placeholder-white/40
                  text-white
                  no-scrollbar
                "
                style={{
                  lineHeight: '28px',
                  overflowY: boxHeight >= MAX_BOX_H ? 'auto' : 'hidden',
                }}
              />
            ) : isWaiting ? (
              <div className="flex-1 h-7" />
            ) : (
              <div className="flex-1 text-xs font-family-satoshi text-white/70 truncate px-1 leading-7">
                {statusText}
              </div>
            )}

            {/* Provider icon */}
            {(isIdle || isActive) && providerIcon && (
              <button
                ref={modelBtnRef}
                onClick={() => setIsModelMenuOpen(!isModelMenuOpen)}
                className="w-7 h-7 flex items-center justify-center rounded-full cursor-pointer shrink-0 mt-0.5 self-start
                  hover:bg-white/15 transition-colors"
              >
                <img src={providerIcon} alt="Model" className="w-5 h-5" />
              </button>
            )}

            {/* Send / Mic / Stop button */}
            {isIdle ? (
              // Show mic button when: Vw is on, input is empty, provider supports STT
              isScreenViewing && !inputText.trim() ? (
                <button
                  onClick={handleToggleMic}
                  className={`
                    w-8 h-8 rounded-full flex items-center justify-center shrink-0 self-start
                    transition-colors duration-200 cursor-pointer
                    ${isMicActive
                      ? 'bg-[#4dd0e1]/20 animate-pulse'
                      : 'bg-white/10 hover:bg-white/20'
                    }
                  `}
                  title={isMicActive ? 'Stop listening' : 'Start listening'}
                >
                  <img
                    src={MicWhite}
                    alt="Mic"
                    className="w-4 h-4"
                    style={isMicActive
                      ? { filter: 'brightness(0) saturate(100%) invert(73%) sepia(30%) saturate(1000%) hue-rotate(150deg) brightness(105%) drop-shadow(0 0 4px #4dd0e1)' }
                      : { opacity: 0.6 }
                    }
                  />
                </button>
              ) : (
                <button
                  onClick={handleSend}
                  className={`
                    w-8 h-8 rounded-full flex items-center justify-center shrink-0 self-start
                    transition-colors duration-200 cursor-pointer
                    ${canSend
                      ? 'bg-white'
                      : 'bg-white/10'
                    }
                  `}
                >
                  <img
                    src={canSend ? UpArrowBlack : UpArrowWhite}
                    alt="Send"
                    className="w-4 h-4"
                  />
                </button>
              )
            ) : (
              <button
                onClick={handleStop}
                disabled={isCancelling}
                className={`
                  w-8 h-8 rounded-full flex items-center justify-center shrink-0 self-start
                  transition-colors duration-200
                  ${isCancelling ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                  bg-white
                `}
              >
                <img src={SquareIcon} alt="Stop" className="w-3 h-3" />
              </button>
            )}
          </div>

        </div>
      </div>

      {/* Settings bar — overlaps below the pill (top-half case) */}
      {isTopHalf && isHovered && (
        <div className="w-full flex justify-center relative z-0">
          <OverlaySettingsBar
            isVisible={true}
            showResponseBox={showResponseBox}
            onToggleResponseBox={onToggleResponseBox}
            onSwitchToDesktop={onSwitchToDesktop}
            onFolderStatus={setFolderStatus}
            isScreenViewing={isScreenViewing}
            onToggleScreenViewing={handleToggleScreenViewing}
            hasMessages={messages.length > 0}
            position="below"
            onDialogChange={(open) => { dialogOpenRef.current = open; }}
          />
        </div>
      )}

      {/* Hidden file input */}
      <input
        type="file"
        multiple
        ref={fileInputRef}
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* Menus — rendered inline (no portal) so Electron mouse capture works */}
      <OverlayPlusMenu
        isOpen={isPlusMenuOpen}
        onClose={() => setIsPlusMenuOpen(false)}
        onUpload={() => fileInputRef.current?.click()}
        anchorRect={plusBtnRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
      />

      <OverlayModelMenu
        isOpen={isModelMenuOpen}
        onClose={() => setIsModelMenuOpen(false)}
        onSelectModel={(selection) => setSelectedModel(selection)}
        selectedModel={selectedModel}
        availableProviderIds={availableProviderIds}
        anchorRect={modelBtnRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
        selectedImageModel={selectedImageModel}
        onSelectImageModel={setSelectedImageModel}
      />

      <OverlayFileMenu
        isOpen={isFileMenuOpen}
        onClose={() => setIsFileMenuOpen(false)}
        attachments={selectedFiles}
        onRemove={removeFile}
        anchorRect={fileIndicatorRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
      />
    </div>
  );
};

export default OverlayInputBox;
