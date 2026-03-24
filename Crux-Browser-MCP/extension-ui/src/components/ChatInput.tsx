import { useState, useCallback, useRef } from 'react';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import { useAutoResize } from '../hooks/useAutoResize';
import ModelSelector from './ModelSelector';

const ACCEPTED_TYPES = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';

export default function ChatInput() {
  const { sendMessage, cancelGeneration, isStreaming } = useChat();
  const { theme } = useTheme();
  const [text, setText] = useState('');
  const [images, setImages] = useState<File[]>([]);
  const { textareaRef, resize, reset } = useAutoResize();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSend = useCallback(() => {
    const trimmed = text.trim();
    if ((!trimmed && images.length === 0) || isStreaming) return;
    // TODO: pass images along with message when backend supports it
    sendMessage(trimmed);
    setText('');
    setImages([]);
    reset();
  }, [text, images, isStreaming, sendMessage, reset]);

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
    if (imageFiles.length > 0) {
      setImages((prev) => [...prev, ...imageFiles]);
    }
    // Reset input so same file can be re-selected
    e.target.value = '';
  }, []);

  const removeImage = useCallback((index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const isDark = theme === 'dark';

  return (
    <div className="px-3 pb-3 pt-1">
      <div
        className={`rounded-[16px] overflow-hidden transition-colors ${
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
              <div key={i} className="relative flex-shrink-0 w-14 h-14 rounded-lg overflow-hidden group">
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
          placeholder="Ask Anything"
          rows={1}
          className="w-full bg-transparent resize-none outline-none px-5 pt-3.5 pb-1 text-sm font-satoshi text-light-text-primary dark:text-white placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary"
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
                className="w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer"
                style={{
                  backgroundColor: isDark ? '#FFFFFF' : '#b9e0a6',
                }}
                title="Stop"
              >
                <svg className="w-3 h-3" viewBox="0 0 24 24" fill={isDark ? '#141414' : '#3D3D3A'}>
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              </button>
            ) : (
              <button
                onClick={handleSend}
                disabled={!text.trim() && images.length === 0}
                className="w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: (text.trim() || images.length > 0)
                    ? isDark ? '#FFFFFF' : '#b9e0a6'
                    : isDark ? '#3B3B3B' : '#E6FADE',
                }}
                title="Send"
              >
                <img
                  src="/assets/uparrow-black.svg"
                  alt="Send"
                  className="w-3.5 h-3.5"
                  style={{
                    filter: (!text.trim() && images.length === 0) ? 'opacity(0.4)' : undefined,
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
