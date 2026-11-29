import '@excalidraw/excalidraw/index.css';
import { useState, useEffect, useMemo, lazy, Suspense, memo} from 'react';
import { useTheme } from '../../../context/ThemeContext';
import ExpandWhite from '../../../assets/expand-white.svg';
import ShrinkWhite from '../../../assets/shrink-white.svg';
import { ExpandedOverlay } from './shared';
import type { McpAppCardProps } from './shared';

// Excalidraw loads its fonts from EXCALIDRAW_ASSET_PATH, else from esm.sh. Serve them locally:
// dev from node_modules, builds from dist/excalidraw-assets (copied by vite.config.ts).
// Absolute URL because the packaged renderer is file:// (origin "null").
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = new URL(
  import.meta.env.DEV ? '/node_modules/@excalidraw/excalidraw/dist/prod/' : './excalidraw-assets/',
  window.location.href,
).href;

// Lazy-load Excalidraw so the base chat bundle does not pay for the editor upfront.
const ExcalidrawComponent = lazy(() =>
  import('@excalidraw/excalidraw').then((mod) => ({ default: mod.Excalidraw }))
);

// MCP payloads can include helper records such as delete instructions that are not real scene nodes.
const VALID_TYPES = new Set([
  'rectangle', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'freedraw', 'image', 'frame',
]);

/**
 * Converts MCP-friendly shape labels into Excalidraw's bound-text format and
 * strips out pseudo-elements such as delete instructions.
 */
function processElements(rawJson: string): any[] {
  let raw: any[];
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return [];
  }

  if (!Array.isArray(raw)) return [];

  // Apply delete pseudo-elements before building the final scene list.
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

    // Expand shape labels into separate bound text nodes.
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
    // Arrow labels use the same bound-text model, but sit above the line.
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

const ExcalidrawCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [expanded, setExpanded] = useState(false);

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
      className={`relative group rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      <div className="bg-white" style={{ height: expanded ? '80vh' : '350px' }}>
        {excalidrawContent}
      </div>
      <button
        onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}
        className="absolute top-2.5 right-2.5 w-8 h-8 flex items-center justify-center rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:bg-black/70 z-10"
        title={expanded ? 'Collapse' : 'Expand'}
      >
        <img src={expanded ? ShrinkWhite : ExpandWhite} alt="" className="w-3.5 h-3.5 select-none" draggable={false} />
      </button>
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

export default memo(ExcalidrawCard);
