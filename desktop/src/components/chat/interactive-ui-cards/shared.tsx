import { useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useEnvironment } from '../../../context/EnvironmentContext';

export interface McpAppCardProps {
  app: import('../../../types/chat').McpAppData;
}

/** Returns dynamic left offset for expanded overlay based on sidebar state */
export const useOverlayLeft = () => {
  const { isSidebarExpanded } = useEnvironment();
  // Sidebar: w-65 = 260px expanded, w-11.5 = 46px collapsed + some padding
  return isSidebarExpanded ? '280px' : '66px';
};

// ─── Shared Expanded Overlay Wrapper ──────────────────────────────────────────

export const ExpandedOverlay = ({ onClose, children }: { onClose: () => void; children: React.ReactNode }) => {
  const overlayLeft = useOverlayLeft();

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-black/60"
        style={{ top: '32px', left: overlayLeft, zIndex: 9998 }}
        onClick={onClose}
        data-overlay-interactive
      />
      <div
        className="fixed right-5 flex items-center justify-center"
        style={{ top: '52px', bottom: '16px', left: `calc(${overlayLeft} + 20px)`, zIndex: 9999 }}
        data-overlay-interactive
      >
        <div className="w-full h-full">
          {children}
        </div>
      </div>
    </>,
    document.body,
  );
};

// ─── Shared Zoom Hook ─────────────────────────────────────────────────────────

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.15;

export const useZoom = () => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const isPanning = useRef(false);
  const lastMouse = useRef({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  const zoomIn = useCallback(() => setZoom((z) => Math.min(z + ZOOM_STEP, MAX_ZOOM)), []);
  const zoomOut = useCallback(() => setZoom((z) => Math.max(z - ZOOM_STEP, MIN_ZOOM)), []);
  const resetZoom = useCallback(() => { setZoom(1); setPan({ x: 0, y: 0 }); }, []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
    setZoom((z) => Math.min(Math.max(z + delta, MIN_ZOOM), MAX_ZOOM));
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    isPanning.current = true;
    lastMouse.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isPanning.current) return;
    const dx = e.clientX - lastMouse.current.x;
    const dy = e.clientY - lastMouse.current.y;
    lastMouse.current = { x: e.clientX, y: e.clientY };
    setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
  }, []);

  const handleMouseUp = useCallback(() => { isPanning.current = false; }, []);

  const imgStyle: React.CSSProperties = {
    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
    transformOrigin: 'center center',
    transition: isPanning.current ? 'none' : 'transform 0.15s ease-out',
    cursor: zoom > 1 ? 'grab' : 'default',
    maxWidth: '100%',
    maxHeight: '100%',
    objectFit: 'contain' as const,
    borderRadius: '0.5rem',
    userSelect: 'none' as const,
  };

  const containerProps = {
    ref: containerRef,
    onWheel: handleWheel,
    onMouseDown: handleMouseDown,
    onMouseMove: handleMouseMove,
    onMouseUp: handleMouseUp,
    onMouseLeave: handleMouseUp,
  };

  return { zoom, imgStyle, containerProps, zoomIn, zoomOut, resetZoom };
};

// ─── Zoom Controls Overlay ──────────────────────────────────────────────────

export const ZoomControls = ({ zoom, zoomIn, zoomOut, resetZoom, isDark }: {
  zoom: number; zoomIn: () => void; zoomOut: () => void; resetZoom: () => void; isDark: boolean;
}) => (
  <div
    className={`absolute top-3 right-3 flex items-center gap-1 rounded-lg px-1 py-0.5 shadow-md z-10 ${
      isDark ? 'bg-dark-input/90 border border-[#444]' : 'bg-white/90 border border-[#ddd]'
    }`}
  >
    <button
      onClick={zoomOut}
      className={`w-6 h-6 flex items-center justify-center rounded text-sm font-bold cursor-pointer transition-colors ${
        isDark ? 'text-gray-300 hover:bg-white/10' : 'text-gray-600 hover:bg-black/5'
      }`}
      title="Zoom out"
    >−</button>
    <button
      onClick={resetZoom}
      className={`px-1.5 h-6 flex items-center justify-center rounded text-[10px] font-family-satoshi cursor-pointer transition-colors ${
        isDark ? 'text-gray-400 hover:bg-white/10' : 'text-gray-500 hover:bg-black/5'
      }`}
      title="Reset zoom"
    >{Math.round(zoom * 100)}%</button>
    <button
      onClick={zoomIn}
      className={`w-6 h-6 flex items-center justify-center rounded text-sm font-bold cursor-pointer transition-colors ${
        isDark ? 'text-gray-300 hover:bg-white/10' : 'text-gray-600 hover:bg-black/5'
      }`}
      title="Zoom in"
    >+</button>
  </div>
);
