import { useRef, useEffect, useCallback, useState, memo} from 'react';
import { createPortal } from 'react-dom';
import PinWhite from '../../assets/pin-white.svg';
import GithubDarkIcon from '../../assets/github-dark.svg';
import NotionIcon from '../../assets/notion-white.svg';
import Context7 from '../../assets/context7.svg';
import CanvaIcon from '../../assets/canva.svg';
import GoogleIcon from '../../assets/google.svg';
import ExcalidrawIcon from '../../assets/Excalidraw.svg';
import FramerIcon from '../../assets/framer.svg';
import RemotionIcon from '../../assets/remotion.png';
import McpIdenticon from '../common/McpIdenticon';
import ChromeIcon from '../../assets/chrome.svg';
import ComputerUseIcon from '../../assets/computer-use.svg';
import PlaywrightIcon from '../../assets/playwright.svg';
import type { MCPInfo } from '../../types/workspace';
import { fetchAvailableMCPs } from '../../api/workspaceApi';

const MCP_ICONS: Record<string, { icon: string; bg?: string }> = {
  github: { icon: GithubDarkIcon },
  notion: { icon: NotionIcon },
  context7: { icon: Context7 },
  canva: { icon: CanvaIcon },
  gmail: { icon: GoogleIcon },
  excalidraw: { icon: ExcalidrawIcon },
  framer: { icon: FramerIcon },
  remotion: { icon: RemotionIcon },
  'chrome-browser': { icon: ChromeIcon },
  'computer-use': { icon: ComputerUseIcon },
  playwright: { icon: PlaywrightIcon },
};

interface OverlayPlusMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onUpload: () => void;
  // Toggles an MCP into/out of the active set. Multi-select; the menu does
  // not connect/disconnect on its own — the parent owns the lifecycle.
  onSelectMcp?: (mcpId: string) => void;
  selectedMcpIds: string[];
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
  // Chat runtime — Cloud chats hide machine-bound (localOnly) connectors.
  runtime?: 'local' | 'cloud';
  // Local-model capability gates: file upload needs vision, MCPs need tools.
  // Default true so cloud models are unaffected.
  modelHasVision?: boolean;
  modelHasTools?: boolean;
}

const OverlayPlusMenu = ({ isOpen, onClose, onUpload, onSelectMcp, selectedMcpIds, anchorRect, direction, runtime = 'local', modelHasVision = true, modelHasTools = true }: OverlayPlusMenuProps) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [availableMcps, setAvailableMcps] = useState<MCPInfo[]>([]);

  const loadMcps = useCallback(async () => {
    try {
      const mcps = await fetchAvailableMCPs();
      setAvailableMcps(mcps);
    } catch (err) {
      console.error('[OverlayPlusMenu] Failed to load MCPs:', err);
    }
  }, []);

  useEffect(() => {
    if (isOpen) loadMcps();
  }, [isOpen, loadMcps]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  if (!isOpen || !anchorRect) return null;

  // Multi-select: toggle and stay open. Parent decides connect vs disconnect
  // based on the previous selection state.
  const handleMcpClick = (mcpId: string) => {
    onSelectMcp?.(mcpId);
  };

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: anchorRect.left,
    zIndex: 10002,
  };

  if (direction === 'above') {
    menuStyle.bottom = window.innerHeight - anchorRect.top + 8;
  } else {
    menuStyle.top = anchorRect.bottom + 8;
  }

  // Portal to <body>: the input pill carries a drag-offset `transform`, and a
  // transformed ancestor makes `position: fixed` children resolve against it,
  // offsetting the menu by the drag amount. Portaling keeps it viewport-anchored.
  return createPortal(
    <>
    {/* Full-screen backdrop to capture outside clicks in overlay */}
    <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
    <div ref={menuRef} style={menuStyle} data-overlay-interactive data-overlay-submenu className="
      w-44 rounded-xl overflow-y-auto max-h-72 custom-scrollbar overlay-animate-in
      overlay-frost
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5 pointer-events-auto
    ">
      <button
        onClick={() => { if (modelHasVision) { onUpload(); onClose(); } }}
        disabled={!modelHasVision}
        title={modelHasVision ? undefined : "This local model has no vision - file uploads aren't available"}
        className={`
          w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
          ${modelHasVision ? 'text-white hover:bg-white/10 cursor-pointer' : 'opacity-40 cursor-not-allowed'}
        `}
      >
        <img src={PinWhite} alt="Upload" className="w-4 h-4" />
        <span>Upload files</span>
      </button>

      {availableMcps
        .filter((mcp) => runtime !== 'cloud' || !mcp.localOnly)
        .map((mcp) => {
        const mcpConfig = MCP_ICONS[mcp.id];
        const icon = mcpConfig?.icon ?? null;
        // MCPs are tool calls — unusable on a local model without tool support.
        const isDisabled = mcp.available === false || !modelHasTools;
        const isSelected = selectedMcpIds.includes(mcp.id);
        return (
          <button
            key={mcp.id}
            onClick={() => !isDisabled && handleMcpClick(mcp.id)}
            disabled={isDisabled}
            title={!modelHasTools ? "This local model has no tool support - MCPs aren't available" : undefined}
            className={`
              w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
              ${isDisabled ? 'opacity-40 cursor-not-allowed' : 'text-white hover:bg-white/10 cursor-pointer'}
              ${isSelected ? 'bg-white/15' : ''}
            `}
          >
            {!mcpConfig ? (
              <McpIdenticon seed={mcp.id || mcp.name} size={16} padding={0.12} className="shrink-0" />
            ) : mcpConfig.bg ? (
              <div className="w-4.5 h-4.5 rounded flex items-center justify-center shrink-0" style={{ backgroundColor: mcpConfig.bg }}>
                <img src={icon!} alt={mcp.name} className="w-3 h-3" />
              </div>
            ) : (
              <img src={icon!} alt={mcp.name} className="w-4 h-4" />
            )}
            <span className="flex-1 text-left">{mcp.name}</span>
            {isSelected && (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
                <path d="M2 6.5L4.5 9L10 3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        );
      })}
    </div>
    </>,
    document.body,
  );
};

export default memo(OverlayPlusMenu);
