import '@excalidraw/excalidraw/index.css';
import { useState, useEffect, useMemo, lazy, Suspense } from 'react';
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

        {/* Main preview area */}
        <div className="flex-1 relative flex items-center justify-center p-4 min-w-0">
          {selected?.thumbnailUrl && !imgErrors.has(selectedIndex) ? (
            <img
              src={selected.thumbnailUrl}
              alt="Canva Design"
              className="max-w-full max-h-full object-contain rounded-lg"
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
                shadow-md transition-all cursor-pointer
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

// ─── Stitch Card ──────────────────────────────────────────────────────────────

const StitchCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;
  const [expanded, setExpanded] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());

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

  const handleImgError = (index: number) => {
    setImgErrors((prev) => new Set(prev).add(index));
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
        style={{ height: expanded ? '75vh' : '350px' }}
      >
        {/* Sidebar — vertical thumbnail list (only if multiple screens) */}
        {screens.length > 1 && (
          <div
            className="flex flex-col gap-2 p-2 overflow-y-auto overflow-x-hidden shrink-0"
            style={{ width: '90px', scrollbarWidth: 'thin' }}
          >
            {screens.map((s, i) => (
              <button
                key={s.id || i}
                onClick={() => setSelectedIndex(i)}
                className={`rounded-lg overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                  i === selectedIndex
                    ? (isDark ? 'border-[#ffb4f6]' : 'border-[#ffb4f6]')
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

        {/* Main preview area */}
        <div className="flex-1 relative flex items-center justify-center p-4 min-w-0">
          {hasScreens && selectedImageUrl && !imgErrors.has(selectedIndex) ? (
            <img
              src={selectedImageUrl}
              alt={selected?.name || 'Stitch Design'}
              className="max-w-full max-h-full object-contain rounded-lg"
              onError={() => handleImgError(selectedIndex)}
            />
          ) : app.imageUrl && !imgErrors.has(-1) ? (
            <img
              src={proxyImageUrl(app.imageUrl)}
              alt="Stitch Design"
              className="max-w-full max-h-full object-contain rounded-lg"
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

          {/* Screen title — bottom left */}
          {selected?.name && (
            <div
              className={`absolute bottom-4 left-4 px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi shadow-md ${
                isDark ? 'bg-dark-input text-white border border-[#444]' : 'bg-white text-light-text-primary border border-[#e0e0e0]'
              }`}
            >
              {selected.name}
            </div>
          )}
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
