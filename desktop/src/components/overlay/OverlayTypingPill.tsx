// components/overlay/OverlayTypingPill.tsx
// A minimal text-only input that floats at the bottom of the overlay for
// typing into Live Assist when you don't want to speak. Same visual pill as
// the main input box, but stripped of every icon/menu/button — the only
// affordance is type + Enter.
//
// Lifecycle:
//   - mounted unconditionally; gates itself on liveActive + isOpen
//   - opens via `crux-toggle-live-type` window event (icon + hotkey use this)
//   - closes on Enter-send, Esc, click outside, or liveActive flipping off

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useLiveAssistContextOptional } from '../../context/LiveAssistContext';

// Sized a touch smaller than the main input pill (520×48) so the two don't
// compete visually when both are on screen — the typing pill is a transient
// sidekick, not a second primary surface.
const MIN_H = 44;
const MAX_H = 180;
const PILL_WIDTH = 460;
const TOGGLE_EVENT = 'crux-toggle-live-type';

const OverlayTypingPill = ({ windowed = false }: { windowed?: boolean }) => {
  const liveAssist = useLiveAssistContextOptional();
  const liveActive = !!liveAssist?.isLive;

  const [isOpen, setIsOpen] = useState(false);
  const [text, setText] = useState('');
  const [height, setHeight] = useState(MIN_H);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setIsOpen(false);
    setText('');
    setHeight(MIN_H);
  }, []);

  // Listen for toggle (icon click + hotkey). Ignored when not in Live Assist.
  useEffect(() => {
    const handler = () => {
      if (!liveActive) return;
      setIsOpen((prev) => !prev);
    };
    window.addEventListener(TOGGLE_EVENT, handler);
    return () => window.removeEventListener(TOGGLE_EVENT, handler);
  }, [liveActive]);

  // If live mode turns off while the pill is open, close it — the typed
  // message would have nowhere to go.
  useEffect(() => {
    if (!liveActive && isOpen) close();
  }, [liveActive, isOpen, close]);

  // Focus the textarea on open.
  useEffect(() => {
    if (!isOpen) return;
    const id = window.setTimeout(() => textareaRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [isOpen]);

  // Auto-grow textarea — mirrors the main input pill's measurement dance.
  // The row uses items-stretch, which makes the textarea's scrollHeight
  // report the *container's* height instead of the content's true height —
  // so a single-char input reads back as the current pill height and the
  // pill only ever grows. Temporarily overriding alignSelf: start breaks
  // that stretching just long enough to measure honestly.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const prevH = ta.style.height;
    const prevAlign = ta.style.alignSelf;
    ta.style.height = 'auto';
    ta.style.alignSelf = 'start';
    const scrollH = ta.scrollHeight;
    ta.style.height = prevH;
    ta.style.alignSelf = prevAlign;
    const needed = Math.max(MIN_H, Math.min(scrollH + 16, MAX_H));
    setHeight(needed);
  }, [text]);

  // Esc closes. Outside-click closes, but we attach after a tick so the
  // opening click (from the keyboard icon) doesn't immediately re-close us.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    let ready = false;
    const readyId = window.setTimeout(() => { ready = true; }, 80);
    const onDown = (e: MouseEvent) => {
      if (!ready) return;
      if (!containerRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.clearTimeout(readyId);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [isOpen, close]);

  const handleSend = useCallback(() => {
    const trimmed = text.trim();
    if (!trimmed || !liveAssist) return;
    liveAssist.sendTypedMessage(trimmed);
    close();
  }, [text, liveAssist, close]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (!isOpen || !liveActive) return null;

  return (
    <div
      ref={containerRef}
      data-overlay-interactive
      className={`pointer-events-auto z-10001 font-family-satoshi ${windowed ? 'relative' : 'fixed left-1/2 bottom-6 -translate-x-1/2'}`}
      style={{ width: PILL_WIDTH, maxWidth: 'calc(100vw - 32px)' }}
    >
      <div
        style={{ height }}
        className="relative w-full rounded-[22px] flex flex-col overflow-hidden
                   overlay-frost
                   border border-white/15 shadow-2xl
                   transition-[height] duration-100 ease-out"
      >
        <div className="flex items-stretch gap-2 px-4 py-1.5 flex-1 min-h-0">
          <textarea
            ref={textareaRef}
            placeholder="Ask anything"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            className="
              flex-1 bg-transparent resize-none outline-none
              text-sm font-family-satoshi
              placeholder-white/40 text-white
              no-scrollbar
            "
            style={{
              lineHeight: '26px',
              overflowY: height >= MAX_H ? 'auto' : 'hidden',
            }}
          />
        </div>
      </div>
    </div>
  );
};

export default memo(OverlayTypingPill);
