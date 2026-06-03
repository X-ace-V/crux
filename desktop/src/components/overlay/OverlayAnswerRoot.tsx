import { useEffect, useRef } from 'react';
import OverlayResponseBox from './OverlayResponseBox';
import { useOverlayBlur } from '../../hooks/useOverlayBlur';

/**
 * Root of the standalone answer window (panel=answer). It renders ONLY the chat
 * response box, "windowed" — i.e. filling its own small content-sized Electron
 * window instead of being absolutely positioned inside a full-screen sheet.
 *
 * Why a separate window: the answer surface is the tall, streaming, GPU-heavy
 * part. Giving it its own content-sized window means no Crux window ever covers
 * the whole screen, so a GPU/compositor failure can only black out this small
 * box — never the entire desktop (the Phase 2 goal).
 *
 * Visibility is owned by the control window, which calls setAnswerVisible() to
 * show/hide this whole OS window. This component just reports its content size
 * (so main shrinks the window to fit) and wires click-through.
 */
const OUTER_MARGIN = 12; // transparent breathing room around the frosted box

const OverlayAnswerRoot = () => {
  const boxRef = useRef<HTMLDivElement>(null);
  useOverlayBlur();

  // Transparent surfaces so only the box paints.
  useEffect(() => {
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
    const appRoot = document.getElementById('root');
    if (appRoot) appRoot.style.background = 'transparent';
  }, []);

  // Report the box's size to main so the window shrinks to fit it (+ a small
  // margin so the rounded frost border isn't clipped at the window edge).
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !window.electronAPI?.resizeOverlayToContent) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      const w = Math.ceil(r.width) + OUTER_MARGIN * 2;
      const h = Math.ceil(r.height) + OUTER_MARGIN * 2;
      if (w > 1 && h > 1) window.electronAPI?.resizeOverlayToContent?.(w, h);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Click-through: capture the mouse over the box, pass it through the
  // transparent margin (mirrors OverlayRoot's mechanism, scoped to this window).
  useEffect(() => {
    const api = window.electronAPI;
    const el = boxRef.current;
    if (!api?.setIgnoreMouseEvents || !el) return;
    const enter = () => api.setIgnoreMouseEvents?.(false);
    const leave = () => api.setIgnoreMouseEvents?.(true, { forward: true });
    el.addEventListener('mouseenter', enter);
    el.addEventListener('mouseleave', leave);
    return () => {
      el.removeEventListener('mouseenter', enter);
      el.removeEventListener('mouseleave', leave);
      api.setIgnoreMouseEvents?.(false);
    };
  }, []);

  return (
    <div style={{ padding: OUTER_MARGIN, width: 'fit-content' }} className="font-family-satoshi">
      <div ref={boxRef} className="pointer-events-auto" data-overlay-interactive>
        <OverlayResponseBox isVisible windowed />
      </div>
    </div>
  );
};

export default OverlayAnswerRoot;
