import { useRef, useEffect, useCallback, useState, memo} from 'react';
import PinWhite from '../../assets/pin-white.svg';
import GithubDarkIcon from '../../assets/github-dark.svg';
import NotionIcon from '../../assets/notion-white.svg';
import Context7 from '../../assets/context7.svg';
import CanvaIcon from '../../assets/canva.svg';
import GoogleIcon from '../../assets/google.svg';
import ExcalidrawIcon from '../../assets/Excalidraw.svg';
import StitchIcon from '../../assets/stitch.svg';
import FramerIcon from '../../assets/framer.svg';
import RemotionIcon from '../../assets/remotion.png';
import WebWhite from '../../assets/web-white.svg';
import type { MCPInfo } from '../../types/cowork';
import { fetchAvailableMCPs, connectMCP } from '../../api/coworkApi';

const MCP_ICONS: Record<string, string> = {
  github: GithubDarkIcon,
  notion: NotionIcon,
  context7: Context7,
  canva: CanvaIcon,
  gmail: GoogleIcon,
  excalidraw: ExcalidrawIcon,
  stitch: StitchIcon,
  framer: FramerIcon,
  remotion: RemotionIcon,
};

interface OverlayPlusMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onUpload: () => void;
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
}

const OverlayPlusMenu = ({ isOpen, onClose, onUpload, anchorRect, direction }: OverlayPlusMenuProps) => {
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

  const handleMcpClick = (mcpId: string) => {
    onClose();
    connectMCP(mcpId).catch((err) => {
      console.error('[OverlayPlusMenu] Failed to connect MCP:', err);
    });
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

  return (
    <>
    {/* Full-screen backdrop to capture outside clicks in overlay */}
    <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-44 rounded-xl overflow-y-auto max-h-72 custom-scrollbar overlay-animate-in
      backdrop-blur-2xl bg-black/60
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5 pointer-events-auto
    ">
      <button
        onClick={() => { onUpload(); onClose(); }}
        className="
          w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
          text-white hover:bg-white/10 cursor-pointer
        "
      >
        <img src={PinWhite} alt="Upload" className="w-4 h-4" />
        <span>Upload files</span>
      </button>

      {availableMcps.map((mcp) => {
        const icon = MCP_ICONS[mcp.id] || WebWhite;
        const isDisabled = mcp.available === false;
        return (
          <button
            key={mcp.id}
            onClick={() => !isDisabled && handleMcpClick(mcp.id)}
            disabled={isDisabled}
            className={`
              w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
              ${isDisabled ? 'opacity-40 cursor-not-allowed' : 'text-white hover:bg-white/10 cursor-pointer'}
            `}
          >
            <img src={icon} alt={mcp.name} className="w-4 h-4" />
            <span>{mcp.name}</span>
          </button>
        );
      })}
    </div>
    </>
  );
};

export default memo(OverlayPlusMenu);
