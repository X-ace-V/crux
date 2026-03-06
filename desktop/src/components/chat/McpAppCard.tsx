import '@excalidraw/excalidraw/index.css';
import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import type { McpAppData } from '../../types/chat';
import ExcalidrawIcon from '../../assets/Excalidraw.svg';
import CanvaIcon from '../../assets/canva.svg';
import StitchIcon from '../../assets/stitch.svg';
import ExpandWhite from '../../assets/expand-white.svg';
import ExpandBlack from '../../assets/expand-black.svg';
import { openExternalUrl } from '../../utils/openExternal';

// Lazy-load Excalidraw to avoid bloating the main bundle
const ExcalidrawComponent = lazy(() =>
  import('@excalidraw/excalidraw').then((mod) => ({ default: mod.Excalidraw }))
);

// Valid Excalidraw element types (filter out MCP pseudo-elements)
const VALID_TYPES = new Set([
  'rectangle', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'freedraw', 'image', 'frame',
]);

/**
 * Convert MCP convenience format (label on shapes) to proper Excalidraw format
 * (bound text elements), and filter out pseudo-elements like cameraUpdate/delete.
 */
function processElements(rawJson: string): any[] {
  let raw: any[];
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return [];
  }

  if (!Array.isArray(raw)) return [];

  // Collect IDs to delete
  const deleteIds = new Set<string>();
  for (const el of raw) {
    if (el.type === 'delete' && el.ids) {
      el.ids.split(',').forEach((id: string) => deleteIds.add(id.trim()));
    }
  }

  const result: any[] = [];

  for (const el of raw) {
    if (!VALID_TYPES.has(el.type)) continue;
    if (deleteIds.has(el.id)) continue;

    const elem = { ...el };

    // Convert label shorthand to bound text element
    if (elem.label && (elem.type === 'rectangle' || elem.type === 'ellipse' || elem.type === 'diamond')) {
      const textId = `${elem.id}_label`;
      const textEl: any = {
        type: 'text',
        id: textId,
        x: elem.x + (elem.width || 0) / 2,
        y: elem.y + (elem.height || 0) / 2,
        width: elem.width || 100,
        height: elem.label.fontSize || 20,
        text: elem.label.text || '',
        fontSize: elem.label.fontSize || 20,
        fontFamily: 1,
        textAlign: 'center',
        verticalAlign: 'middle',
        containerId: elem.id,
        originalText: elem.label.text || '',
        autoResize: true,
      };
      elem.boundElements = [...(elem.boundElements || []), { id: textId, type: 'text' }];
      delete elem.label;
      result.push(elem);
      result.push(textEl);
    }
    // Convert label on arrows
    else if (elem.label && elem.type === 'arrow') {
      const textId = `${elem.id}_label`;
      const textEl: any = {
        type: 'text',
        id: textId,
        x: elem.x + (elem.width || 0) / 2,
        y: elem.y - 10,
        width: 100,
        height: elem.label.fontSize || 16,
        text: elem.label.text || '',
        fontSize: elem.label.fontSize || 16,
        fontFamily: 1,
        textAlign: 'center',
        verticalAlign: 'middle',
        containerId: elem.id,
        originalText: elem.label.text || '',
        autoResize: true,
      };
      elem.boundElements = [...(elem.boundElements || []), { id: textId, type: 'text' }];
      delete elem.label;
      result.push(elem);
      result.push(textEl);
    } else {
      result.push(elem);
    }
  }

  return result;
}

interface McpAppCardProps {
  app: McpAppData;
}

/** Returns dynamic left offset for expanded overlay based on sidebar state */
const useOverlayLeft = () => {
  const { isSidebarExpanded } = useEnvironment();
  // Sidebar: w-65 = 260px expanded, w-11.5 = 46px collapsed + some padding
  return isSidebarExpanded ? '280px' : '66px';
};

// ─── Shared Expanded Overlay Wrapper ──────────────────────────────────────────

const ExpandedOverlay = ({ onClose, children }: { onClose: () => void; children: React.ReactNode }) => {
  const overlayLeft = useOverlayLeft();

  return (
    <>
      <div
        className="fixed inset-0 bg-black/60 z-60"
        style={{ top: '32px', left: overlayLeft }}
        onClick={onClose}
      />
      <div
        className="fixed right-5 z-60 flex items-center justify-center"
        style={{ top: '52px', bottom: '16px', left: `calc(${overlayLeft} + 20px)` }}
      >
        <div className="w-full h-full">
          {children}
        </div>
      </div>
    </>
  );
};

// ─── Shared Zoom Hook ─────────────────────────────────────────────────────────

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.15;

const useZoom = () => {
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

const ZoomControls = ({ zoom, zoomIn, zoomOut, resetZoom, isDark }: {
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

// ─── Excalidraw Card ───────────────────────────────────────────────────────────

const ExcalidrawCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [expanded, setExpanded] = useState(false);
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;

  const elements = useMemo(() => processElements(app.elements), [app.elements]);

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const excalidrawContent = (
    <Suspense
      fallback={
        <div className="flex items-center justify-center h-full bg-white text-gray-400 font-family-satoshi text-sm">
          Loading diagram...
        </div>
      }
    >
      <ExcalidrawComponent
        initialData={{ elements }}
        UIOptions={{
          canvasActions: {
            export: false,
            saveAsImage: false,
            loadScene: false,
          },
        }}
        theme="light"
        viewModeEnabled={!expanded}
      />
    </Suspense>
  );

  const cardContent = (
    <div
      className={`rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ backgroundColor: isDark ? '#212121' : '#ffffff' }}
      >
        <div className="flex items-center gap-2">
          <img src={ExcalidrawIcon} alt="Excalidraw" className="w-5 h-5" />
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-light-text-primary'
            }`}
          >
            Excalidraw
          </span>
        </div>

        <button
          onClick={() => setExpanded(!expanded)}
          className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer"
          title={expanded ? 'Collapse' : 'Expand'}
        >
          <img src={expandIcon} alt="Expand" className="w-4 h-4" />
        </button>
      </div>

      {/* Excalidraw canvas */}
      <div className="bg-white" style={{ height: expanded ? '80vh' : '350px' }}>
        {excalidrawContent}
      </div>
    </div>
  );

  if (expanded) {
    return (
      <ExpandedOverlay onClose={() => setExpanded(false)}>
        {cardContent}
      </ExpandedOverlay>
    );
  }

  return cardContent;
};

// ─── Canva Card ────────────────────────────────────────────────────────────────

const CanvaCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;

  const candidates = app.candidates;
  const hasCandidates = candidates && candidates.length > 0;

  // For single-design responses (get-design, create-design)
  const singleDesign = !hasCandidates && (app.thumbnailUrl || app.editUrl || app.viewUrl)
    ? { candidateId: app.designId || '', url: app.editUrl || app.viewUrl || '', thumbnailUrl: app.thumbnailUrl || '' }
    : null;

  const allDesigns = hasCandidates ? candidates : (singleDesign ? [singleDesign] : []);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());
  const { zoom, imgStyle, containerProps, zoomIn, zoomOut, resetZoom } = useZoom();

  const selected = allDesigns[selectedIndex] || allDesigns[0];

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const handleImgError = (index: number) => {
    setImgErrors((prev) => new Set(prev).add(index));
  };

  const handleEditInCanva = () => {
    if (selected?.url) openExternalUrl(selected.url);
  };

  const cardContent = (
    <div
      className={`rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ backgroundColor: isDark ? '#212121' : '#ffffff' }}
      >
        <div className="flex items-center gap-2">
          <img src={CanvaIcon} alt="Canva" className="w-5 h-5" />
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-light-text-primary'
            }`}
          >
            Canva
          </span>
        </div>

        <button
          onClick={() => setExpanded(!expanded)}
          className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer"
          title={expanded ? 'Collapse' : 'Expand'}
        >
          <img src={expandIcon} alt="Expand" className="w-4 h-4" />
        </button>
      </div>

      {/* Body: sidebar thumbnails + large preview */}
      <div
        className={`flex ${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '320px' }}
      >
        {/* Sidebar — vertical thumbnail list (only if multiple designs) */}
        {allDesigns.length > 1 && (
          <div
            className="flex flex-col gap-2 p-2 overflow-y-auto overflow-x-hidden shrink-0"
            style={{ width: '90px', scrollbarWidth: 'thin' }}
          >
            {allDesigns.map((d, i) => (
              <button
                key={d.candidateId || i}
                onClick={() => setSelectedIndex(i)}
                className={`rounded-lg overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                  i === selectedIndex
                    ? (isDark ? 'border-white' : 'border-black')
                    : (isDark ? 'border-[#444] hover:border-[#666]' : 'border-[#ddd] hover:border-[#aaa]')
                }`}
                style={{ width: '74px', height: '56px' }}
              >
                {d.thumbnailUrl && !imgErrors.has(i) ? (
                  <img
                    src={d.thumbnailUrl}
                    alt={`Design ${i + 1}`}
                    className="w-full h-full object-cover"
                    onError={() => handleImgError(i)}
                  />
                ) : (
                  <div className={`w-full h-full flex items-center justify-center text-xs ${
                    isDark ? 'bg-[#2a2a2a] text-gray-500' : 'bg-[#eee] text-gray-400'
                  }`}>
                    {i + 1}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Main preview area with zoom */}
        <div
          className="flex-1 relative flex items-center justify-center p-4 min-w-0 overflow-hidden"
          {...containerProps}
        >
          <ZoomControls zoom={zoom} zoomIn={zoomIn} zoomOut={zoomOut} resetZoom={resetZoom} isDark={isDark} />

          {selected?.thumbnailUrl && !imgErrors.has(selectedIndex) ? (
            <img
              src={selected.thumbnailUrl}
              alt="Canva Design"
              style={imgStyle}
              draggable={false}
              onError={() => handleImgError(selectedIndex)}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 text-gray-400">
              <img src={CanvaIcon} alt="Canva" className="w-12 h-12 opacity-50" />
              <span className="text-sm font-family-satoshi">Preview unavailable</span>
            </div>
          )}

          {/* "Edit in Canva" button — bottom right */}
          {selected?.url && (
            <button
              onClick={handleEditInCanva}
              className={`absolute bottom-4 right-4 flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium font-family-satoshi
                shadow-md transition-all cursor-pointer z-10
                ${isDark
                  ? 'bg-dark-input text-white border border-[#444] hover:bg-[#333]'
                  : 'bg-white text-light-text-primary border border-[#e0e0e0] hover:bg-gray-50'
                }`}
            >
              <img src={CanvaIcon} alt="" className="w-4 h-4" />
              Edit in Canva
            </button>
          )}
        </div>
      </div>
    </div>
  );

  // Expanded: render as fixed overlay
  if (expanded) {
    return (
      <ExpandedOverlay onClose={() => setExpanded(false)}>
        {cardContent}
      </ExpandedOverlay>
    );
  }

  return cardContent;
};

// ─── Stitch helpers ─────────────────────────────────────────────────────────

/** Extract imageUrl from a screen object — handles both normalized and raw API shapes */
const getScreenImageUrl = (screen: any): string => {
  if (!screen) return '';
  return screen.imageUrl || screen.screenshot?.downloadUrl || screen.thumbnailScreenshot?.downloadUrl || '';
};

/** Proxy Google image URLs through backend to attach auth headers */
const proxyImageUrl = (url: string): string => {
  if (!url) return '';
  // Only proxy Google-hosted URLs that likely need auth
  if (url.includes('googleapis.com') || url.includes('googleusercontent.com')) {
    return `http://localhost:3000/api/mcp/image-proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
};

// ─── Stitch Tab Types ─────────────────────────────────────────────────────────

type StitchTab = 'preview' | 'code' | 'image';

// ─── Stitch Card ──────────────────────────────────────────────────────────────

const StitchCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;
  const [expanded, setExpanded] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());
  const [activeTab, setActiveTab] = useState<StitchTab>('preview');
  const [fetchedCode, setFetchedCode] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const { zoom, imgStyle, containerProps, zoomIn, zoomOut, resetZoom } = useZoom();

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const screens = app.screens || [];
  const selected = screens[selectedIndex] || screens[0];
  const selectedImageUrl = proxyImageUrl(getScreenImageUrl(selected) || app.imageUrl || '');
  const hasScreens = screens.length > 0 && screens.some((s) => getScreenImageUrl(s));

  // Determine code URL for the selected screen
  const codeUrl = selected?.codeUrl || app.code || '';
  const isCodeUrl = codeUrl.startsWith('http');
  const hasCode = isCodeUrl || (!!codeUrl && codeUrl.length > 10); // Only show code tab if there's a real URL or inline code

  // Fetch HTML code when preview/code tab is active and we have a URL to fetch
  useEffect(() => {
    if ((activeTab === 'preview' || activeTab === 'code') && isCodeUrl && !fetchedCode && !codeLoading && !codeError) {
      setCodeLoading(true);
      const proxyUrl = proxyImageUrl(codeUrl);
      console.log('[STITCH] Fetching code from:', proxyUrl);
      fetch(proxyUrl, { credentials: 'include' })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.text();
        })
        .then((html) => {
          setFetchedCode(html);
          setCodeLoading(false);
        })
        .catch((err) => {
          console.error('[STITCH] Code fetch failed:', err);
          setCodeError(err.message || 'Failed to load code');
          setCodeLoading(false);
        });
    }
  }, [activeTab, codeUrl, isCodeUrl, fetchedCode, codeLoading, codeError]);

  // Reset fetched code when selected screen changes
  useEffect(() => {
    setFetchedCode(null);
    setCodeError(null);
    setCodeLoading(false);
  }, [selectedIndex]);

  // Resolved HTML code: fetched from URL or inline content
  const htmlCode = isCodeUrl ? fetchedCode : (codeUrl || null);

  const handleImgError = (index: number) => {
    setImgErrors((prev) => new Set(prev).add(index));
  };

  const handleCopyCode = () => {
    if (htmlCode) {
      navigator.clipboard.writeText(htmlCode).then(() => {
        setCodeCopied(true);
        setTimeout(() => setCodeCopied(false), 2000);
      });
    }
  };

  const handleOpenInStitch = () => {
    const url = app.projectUrl || 'https://stitch.withgoogle.com';
    openExternalUrl(url);
  };

  // Tab button component
  const TabButton = ({ tab, label }: { tab: StitchTab; label: string }) => (
    <button
      onClick={() => setActiveTab(tab)}
      className={`px-2.5 py-1 text-xs font-medium font-family-satoshi rounded-md transition-all cursor-pointer ${
        activeTab === tab
          ? (isDark ? 'bg-[#ffb4f6]/20 text-[#ffb4f6]' : 'bg-[#ffb4f6]/20 text-[#c040a0]')
          : (isDark ? 'text-gray-400 hover:text-gray-200 hover:bg-white/5' : 'text-gray-500 hover:text-gray-700 hover:bg-black/5')
      }`}
    >
      {label}
    </button>
  );

  // Loading spinner
  const LoadingSpinner = () => (
    <div className="flex flex-col items-center justify-center gap-3 h-full">
      <div className="w-6 h-6 border-2 border-[#ffb4f6] border-t-transparent rounded-full animate-spin" />
      <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
        Loading code...
      </span>
    </div>
  );

  // Preview tab content — live HTML in sandboxed iframe, falls back to image
  const PreviewContent = () => {
    if (codeLoading) return <LoadingSpinner />;
    if (codeError || !htmlCode) {
      // Fallback to screenshot if code not available or failed to load
      return <ImageContent />;
    }
    return (
      <iframe
        srcDoc={htmlCode}
        sandbox="allow-scripts allow-same-origin"
        className="w-full h-full rounded-lg border-0"
        title="Stitch Live Preview"
        style={{ backgroundColor: '#fff' }}
      />
    );
  };

  // Code tab content — syntax display with copy button
  const CodeContent = () => {
    if (codeLoading) return <LoadingSpinner />;
    if (codeError) {
      return (
        <div className="flex flex-col items-center justify-center gap-2 h-full">
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-red-400' : 'text-red-500'}`}>
            Failed to load code: {codeError}
          </span>
          <button
            onClick={() => { setFetchedCode(null); setCodeError(null); }}
            className={`text-xs px-2 py-1 rounded cursor-pointer ${isDark ? 'bg-white/10 text-gray-300' : 'bg-black/5 text-gray-600'}`}
          >
            Retry
          </button>
        </div>
      );
    }
    if (!htmlCode) {
      return (
        <div className="flex items-center justify-center h-full">
          <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
            No code available for this screen
          </span>
        </div>
      );
    }
    return (
      <div className="relative h-full flex flex-col">
        {/* Copy button */}
        <div className="flex items-center justify-between px-3 py-1.5 shrink-0" style={{ borderBottom: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}>
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            HTML • {(htmlCode.length / 1024).toFixed(1)} KB
          </span>
          <button
            onClick={handleCopyCode}
            className={`flex items-center gap-1.5 px-2 py-1 rounded text-xs font-family-satoshi cursor-pointer transition-all ${
              codeCopied
                ? 'bg-green-500/20 text-green-400'
                : isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'
            }`}
          >
            {codeCopied ? 'Copied!' : 'Copy'}
          </button>
        </div>
        {/* Code block */}
        <pre
          className={`flex-1 overflow-auto p-3 text-xs font-mono leading-relaxed ${
            isDark ? 'text-gray-300' : 'text-gray-700'
          }`}
          style={{ scrollbarWidth: 'thin', tabSize: 2 }}
        >
          <code>{htmlCode}</code>
        </pre>
      </div>
    );
  };

  // Image tab content (screenshot) with zoom
  const ImageContent = () => (
    <div
      className="flex-1 relative flex items-center justify-center p-4 min-w-0 h-full overflow-hidden"
      {...containerProps}
    >
      <ZoomControls zoom={zoom} zoomIn={zoomIn} zoomOut={zoomOut} resetZoom={resetZoom} isDark={isDark} />

      {hasScreens && selectedImageUrl && !imgErrors.has(selectedIndex) ? (
        <img
          src={selectedImageUrl}
          alt={selected?.name || 'Stitch Design'}
          style={imgStyle}
          draggable={false}
          onError={() => handleImgError(selectedIndex)}
        />
      ) : app.imageUrl && !imgErrors.has(-1) ? (
        <img
          src={proxyImageUrl(app.imageUrl)}
          alt="Stitch Design"
          style={imgStyle}
          draggable={false}
          onError={() => handleImgError(-1)}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 text-gray-400">
          <div className="w-12 h-12 rounded-lg flex items-center justify-center" style={{ backgroundColor: '#ffb4f6' }}>
            <img src={StitchIcon} alt="Stitch" className="w-8 h-8 opacity-70" />
          </div>
          <span className="text-sm font-family-satoshi">Preview unavailable</span>
        </div>
      )}
    </div>
  );

  const cardContent = (
    <div
      className={`rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      {/* Header with tabs */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ backgroundColor: isDark ? '#212121' : '#ffffff' }}
      >
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded flex items-center justify-center" style={{ backgroundColor: '#ffb4f6' }}>
            <img src={StitchIcon} alt="Stitch" className="w-3.5 h-3.5" />
          </div>
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-light-text-primary'
            }`}
          >
            Stitch
          </span>
        </div>

        {/* Tabs + expand */}
        <div className="flex items-center gap-1">
          <div className={`flex items-center gap-0.5 rounded-lg px-1 py-0.5 ${isDark ? 'bg-white/5' : 'bg-black/5'}`}>
            <TabButton tab="preview" label="Preview" />
            {hasCode && <TabButton tab="code" label="Code" />}
            <TabButton tab="image" label="Image" />
          </div>

          <button
            onClick={() => setExpanded(!expanded)}
            className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer ml-1"
            title={expanded ? 'Collapse' : 'Expand'}
          >
            <img src={expandIcon} alt="Expand" className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body: sidebar thumbnails + main content area */}
      <div
        className={`flex ${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '350px' }}
      >
        {/* Sidebar — vertical thumbnail list (only if multiple screens) */}
        {screens.length > 1 && (
          <div
            className="flex flex-col gap-2 p-2 overflow-y-auto overflow-x-hidden shrink-0"
            style={{ width: '90px', scrollbarWidth: 'thin', borderRight: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}
          >
            {screens.map((s, i) => (
              <button
                key={s.id || i}
                onClick={() => setSelectedIndex(i)}
                className={`rounded-lg overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                  i === selectedIndex
                    ? 'border-[#ffb4f6]'
                    : (isDark ? 'border-[#444] hover:border-[#666]' : 'border-[#ddd] hover:border-[#aaa]')
                }`}
                style={{ width: '74px', height: '56px' }}
                title={s.name || `Screen ${i + 1}`}
              >
                {getScreenImageUrl(s) && !imgErrors.has(i) ? (
                  <img
                    src={proxyImageUrl(getScreenImageUrl(s))}
                    alt={s.name || `Screen ${i + 1}`}
                    className="w-full h-full object-cover"
                    onError={() => handleImgError(i)}
                  />
                ) : (
                  <div className={`w-full h-full flex items-center justify-center text-xs ${
                    isDark ? 'bg-[#2a2a2a] text-gray-500' : 'bg-[#eee] text-gray-400'
                  }`}>
                    {i + 1}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Main content area — changes based on active tab */}
        <div className="flex-1 relative min-w-0 flex flex-col">
          <div className="flex-1 overflow-hidden">
            {activeTab === 'preview' && <PreviewContent />}
            {activeTab === 'code' && <CodeContent />}
            {activeTab === 'image' && <ImageContent />}
          </div>

          {/* Bottom bar: screen name + action buttons */}
          <div
            className={`flex items-center justify-between px-3 py-2 shrink-0 ${
              isDark ? 'border-t border-[#333]' : 'border-t border-[#e0e0e0]'
            }`}
          >
            {/* Screen name */}
            <span className={`text-xs font-family-satoshi truncate ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
              {selected?.name || 'Design Preview'}
            </span>

            {/* Action buttons */}
            <div className="flex items-center gap-2 shrink-0">
              {htmlCode && activeTab !== 'code' && (
                <button
                  onClick={handleCopyCode}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-family-satoshi cursor-pointer transition-all ${
                    codeCopied
                      ? 'bg-green-500/20 text-green-400'
                      : isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'
                  }`}
                >
                  {codeCopied ? 'Copied!' : 'Copy Code'}
                </button>
              )}
              <button
                onClick={handleOpenInStitch}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-all ${
                  isDark
                    ? 'bg-[#ffb4f6]/15 text-[#ffb4f6] hover:bg-[#ffb4f6]/25'
                    : 'bg-[#ffb4f6]/15 text-[#c040a0] hover:bg-[#ffb4f6]/25'
                }`}
              >
                <div className="w-3.5 h-3.5 rounded flex items-center justify-center" style={{ backgroundColor: '#ffb4f6' }}>
                  <img src={StitchIcon} alt="" className="w-2.5 h-2.5" />
                </div>
                Open in Stitch
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (expanded) {
    return (
      <ExpandedOverlay onClose={() => setExpanded(false)}>
        {cardContent}
      </ExpandedOverlay>
    );
  }

  return cardContent;
};

// ─── Main Router ───────────────────────────────────────────────────────────────

const McpAppCard = ({ app }: McpAppCardProps) => {
  if (app.appType === 'canva') {
    return <CanvaCard app={app} />;
  }
  if (app.appType === 'stitch') {
    return <StitchCard app={app} />;
  }
  return <ExcalidrawCard app={app} />;
};

export default McpAppCard;
