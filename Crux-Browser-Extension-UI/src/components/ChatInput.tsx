import { useState, useCallback, useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import { useBrowserLock } from '../context/BrowserLockContext';
import { useAutoResize } from '../hooks/useAutoResize';
import ModelSelector from './ModelSelector';

const ACCEPTED_TYPES = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
const MAX_IMAGES = 5;

interface Props {
  externalFiles?: File[] | null;
  onExternalFilesProcessed?: () => void;
}

export default function ChatInput({ externalFiles, onExternalFilesProcessed }: Props) {
  const { sendMessage, cancelGeneration, isStreaming, cancelling } = useChat();
  const { theme } = useTheme();
  const { busyByDesktop } = useBrowserLock();
  const [text, setText] = useState('');
  const [images, setImages] = useState<File[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const { textareaRef, resize, reset } = useAutoResize();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Auto-focus textarea on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Re-focus textarea when streaming finishes
  const wasStreamingRef = useRef(false);
  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) {
      textareaRef.current?.focus();
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }, []);

  /** Add images with limit check */
  const addImages = useCallback((newFiles: File[]) => {
    setImages((prev) => {
      const combined = [...prev, ...newFiles];
      if (combined.length > MAX_IMAGES) {
        showToast(`Maximum ${MAX_IMAGES} images allowed`);
        return combined.slice(0, MAX_IMAGES);
      }
      return combined;
    });
  }, [showToast]);

  // Process externally dropped files (from App drag-and-drop)
  useEffect(() => {
    if (externalFiles && externalFiles.length > 0) {
      const imageFiles = externalFiles.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length > 0) addImages(imageFiles);
      onExternalFilesProcessed?.();
    }
  }, [externalFiles, onExternalFilesProcessed, addImages]);

  const handleSend = useCallback(() => {
    const trimmed = text.trim();
    if ((!trimmed && images.length === 0) || isStreaming || busyByDesktop) return;
    sendMessage(trimmed, images.length > 0 ? images : undefined);
    setText('');
    setImages([]);
    reset();
    textareaRef.current?.focus();
  }, [text, images, isStreaming, busyByDesktop, sendMessage, reset]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length > 0) addImages(imageFiles);
    e.target.value = '';
  }, [addImages]);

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
    if (pastedImages.length > 0) addImages(pastedImages);
    // Don't preventDefault — let text pastes still work
  }, [addImages]);

  const removeImage = useCallback((index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const isDark = theme === 'dark';

  return (
    <div className="px-3 pb-3 pt-1 relative">
      {/* Toast */}
      {toast && (
        <div className="absolute -top-9 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-red-500/90 text-white text-xs font-satoshi whitespace-nowrap z-50 animate-fade-in flex items-center gap-2">
          <span>{toast}</span>
          <button
            onClick={() => { clearTimeout(toastTimer.current); setToast(null); }}
            className="shrink-0 p-0.5 rounded hover:bg-white/20 transition-colors"
            aria-label="Dismiss"
          >
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7"/>
            </svg>
          </button>
        </div>
      )}
      <div
        className={`rounded-2xl overflow-visible transition-colors ${
          isDark ? 'bg-dark-input' : 'bg-light-input'
        }`}
        style={isDark ? undefined : {
          border: '1px solid #B9E0A6',
          boxShadow: '0 2px 12px 0 rgba(185, 224, 166, 0.25)',
        }}
      >
        {/* Image previews */}
        {images.length > 0 && (
          <div className="flex gap-2 px-4 pt-3 overflow-x-auto">
            {images.map((img, i) => (
              <div key={i} className="relative shrink-0 w-14 h-14 rounded-lg overflow-hidden group">
                <img
                  src={URL.createObjectURL(img)}
                  alt={img.name}
                  className="w-full h-full object-cover"
                />
                <button
                  onClick={() => removeImage(i)}
                  className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/60 text-white flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            resize();
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          disabled={busyByDesktop}
          placeholder={busyByDesktop ? 'Chrome is being used by the desktop app' : 'Ask Anything'}
          rows={1}
          className="w-full bg-transparent resize-none outline-none px-5 pt-3.5 pb-1 text-sm font-satoshi text-light-text-primary dark:text-white placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary disabled:cursor-not-allowed"
          style={{ minHeight: 48, maxHeight: 200 }}
        />

        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_TYPES}
          multiple
          onChange={handleFileSelect}
          className="hidden"
        />

        {/* Toolbar */}
        <div className="flex items-center justify-between px-3 pb-2.5">
          {/* Left: image upload */}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-accent-tint dark:hover:bg-dark-circle-bg transition-colors cursor-pointer"
            title="Attach image"
          >
            <img
              src={isDark ? '/assets/image-upload-white.svg' : '/assets/image-upload-black.svg'}
              alt="Attach image"
              className="w-3 h-3"
            />
          </button>

          {/* Right: model selector + send/stop */}
          <div className="flex items-center gap-1">
            <ModelSelector />

            {isStreaming ? (
              <button
                onClick={cancelGeneration}
                disabled={cancelling}
                className="w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:cursor-wait"
                style={{
                  backgroundColor: isDark ? '#FFFFFF' : '#b9e0a6',
                }}
                title={cancelling ? 'Stopping…' : 'Stop'}
              >
                {cancelling ? (
                  <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="10" stroke={isDark ? '#141414' : '#3D3D3A'} strokeWidth="3" strokeOpacity="0.25" />
                    <path d="M12 2a10 10 0 0 1 10 10" stroke={isDark ? '#141414' : '#3D3D3A'} strokeWidth="3" strokeLinecap="round" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill={isDark ? '#141414' : '#3D3D3A'}>
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                )}
              </button>
            ) : (
              <button
                onClick={handleSend}
                disabled={(!text.trim() && images.length === 0) || busyByDesktop}
                className="w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  backgroundColor: (text.trim() || images.length > 0) && !busyByDesktop
                    ? isDark ? '#FFFFFF' : '#b9e0a6'
                    : isDark ? '#3B3B3B' : '#E6FADE',
                }}
                title={busyByDesktop ? 'Chrome is being used by the desktop app' : 'Send'}
              >
                <img
                  src="/assets/uparrow-black.svg"
                  alt="Send"
                  className="w-3.5 h-3.5"
                  style={{
                    filter: ((!text.trim() && images.length === 0) || busyByDesktop) ? 'opacity(0.4)' : undefined,
                  }}
                />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
