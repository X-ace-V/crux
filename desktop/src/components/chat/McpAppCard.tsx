import '@excalidraw/excalidraw/index.css';
import { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { useTheme } from '../../context/ThemeContext';
import type { McpAppData } from '../../types/chat';
import ExcalidrawIcon from '../../assets/Excalidraw.svg';
import ExpandWhite from '../../assets/expand-white.svg';
import ExpandBlack from '../../assets/expand-black.svg';

// Lazy-load Excalidraw to avoid bloating the main bundle
const ExcalidrawComponent = lazy(() =>
  import('@excalidraw/excalidraw').then((mod) => ({ default: mod.Excalidraw }))
);

// Map tool names to display names and icons
const MCP_APP_META: Record<string, { label: string; icon: string }> = {
  excalidraw_create_view: { label: 'Excalidraw', icon: ExcalidrawIcon },
  create_view: { label: 'Excalidraw', icon: ExcalidrawIcon },
};

const DEFAULT_META = { label: 'Excalidraw', icon: ExcalidrawIcon };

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

const McpAppCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [expanded, setExpanded] = useState(false);

  const meta = MCP_APP_META[app.toolName] || DEFAULT_META;
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;

  // Process elements once
  const elements = useMemo(() => processElements(app.elements), [app.elements]);

  // Close expanded view on Escape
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
          {meta.icon && (
            <img src={meta.icon} alt={meta.label} className="w-5 h-5" />
          )}
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-[#3D3D3A]'
            }`}
          >
            {meta.label}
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

  // Expanded: render as fixed overlay
  if (expanded) {
    return (
      <>
        <div
          className="fixed inset-0 bg-black/60 z-[60]"
          style={{ top: '32px' }}
          onClick={() => setExpanded(false)}
        />
        <div className="fixed left-20 right-20 z-[60] flex items-center justify-center" style={{ top: '72px', bottom: '48px' }}>
          <div className="w-full h-full max-w-[1200px]">
            {cardContent}
          </div>
        </div>
      </>
    );
  }

  return cardContent;
};

export default McpAppCard;
