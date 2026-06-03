import { useCallback, useRef } from 'react';
import type React from 'react';

/**
 * Drag a content-sized overlay panel by moving its OS window (Phase 2 overlay).
 *
 * Small panel windows are dragged by relocating the whole window rather than
 * repositioning a CSS element inside a full-screen sheet. We track ABSOLUTE
 * screen coordinates between mousemove events — robust because the window moves
 * out from under the cursor as we drag — and ask main to translate the window
 * by each delta via `moveOverlayBy`.
 *
 * Returns an `onMouseDown` to spread onto the panel's drag surface (e.g. the
 * box header). Drags started on interactive controls (buttons/inputs, or any
 * `[data-no-drag]`) are ignored so clicks still work.
 */
export function useOverlayWindowDrag() {
  const last = useRef<{ x: number; y: number } | null>(null);

  return useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [data-no-drag]')) return;
    e.preventDefault();
    last.current = { x: e.screenX, y: e.screenY };

    const onMove = (ev: MouseEvent) => {
      if (!last.current) return;
      const dx = ev.screenX - last.current.x;
      const dy = ev.screenY - last.current.y;
      last.current = { x: ev.screenX, y: ev.screenY };
      if (dx || dy) window.electronAPI?.moveOverlayBy?.(dx, dy);
    };
    const onUp = () => {
      last.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);
}
