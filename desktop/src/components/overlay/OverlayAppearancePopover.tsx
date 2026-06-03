// components/overlay/OverlayAppearancePopover.tsx
// Bottom-centered popover for live-tuning the overlay's frosted-glass blur.
// Mirrors the OverlayTypingPill positioning + open/close model: opens via
// `crux-toggle-overlay-appearance` window event (dispatched from the
// settings-bar appearance icon), closes on Esc or outside click.

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { OVERLAY_BLUR_MAX, OVERLAY_BLUR_MIN, useOverlayBlur } from '../../hooks/useOverlayBlur';

const TOGGLE_EVENT = 'crux-toggle-overlay-appearance';
const POPOVER_WIDTH = 340;

const OverlayAppearancePopover = ({ windowed = false }: { windowed?: boolean }) => {
  const [blur, setBlur] = useOverlayBlur();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = () => setIsOpen((prev) => !prev);
    window.addEventListener(TOGGLE_EVENT, handler);
    return () => window.removeEventListener(TOGGLE_EVENT, handler);
  }, []);

  const close = useCallback(() => setIsOpen(false), []);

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

  if (!isOpen) return null;

  const pct = ((blur - OVERLAY_BLUR_MIN) / (OVERLAY_BLUR_MAX - OVERLAY_BLUR_MIN)) * 100;

  return (
    <div
      ref={containerRef}
      data-overlay-interactive
      className={`pointer-events-auto z-10001 font-family-satoshi ${windowed ? 'relative' : 'fixed left-1/2 bottom-6 -translate-x-1/2'}`}
      style={{ width: POPOVER_WIDTH, maxWidth: 'calc(100vw - 32px)' }}
    >
      <div className="overlay-frost border border-white/15 shadow-2xl rounded-full px-4 py-2.5 flex items-center gap-3">
        <span className="text-xs text-white/75 tracking-wide shrink-0">Blur</span>
        <input
          type="range"
          min={OVERLAY_BLUR_MIN}
          max={OVERLAY_BLUR_MAX}
          step={1}
          value={blur}
          onChange={(e) => setBlur(Number(e.target.value))}
          className="overlay-blur-slider flex-1"
          style={{ ['--slider-fill' as any]: `${pct}%` }}
          aria-label="Overlay blur level"
        />
      </div>
    </div>
  );
};

export default memo(OverlayAppearancePopover);
