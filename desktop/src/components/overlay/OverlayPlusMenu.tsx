import { useRef, useEffect, useCallback, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import PinWhite from '../../assets/pin-white.svg';
import PinBlack from '../../assets/pin-black.svg';
import GithubIcon from '../../assets/github.svg';
import GithubDarkIcon from '../../assets/github-dark.svg';
import NotionIcon from '../../assets/notion-white.svg';
import NotionDarkIcon from '../../assets/notion-black.svg';
import Context7 from '../../assets/context7.svg';
import CanvaIcon from '../../assets/canva.svg';
import GoogleIcon from '../../assets/google.svg';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import BrowserWhite from '../../assets/browser-white.svg';
import BrowserBlack from '../../assets/browser-black.svg';
import DeepBlack from '../../assets/deep-black.svg';
import DeepWhite from '../../assets/deep-white.svg';
import type { MCPInfo } from '../../types/cowork';
import { fetchAvailableMCPs, connectMCP } from '../../api/coworkApi';

const MCP_ICONS: Record<string, { light: string; dark: string }> = {
  github: { light: GithubIcon, dark: GithubDarkIcon },
  notion: { light: NotionDarkIcon, dark: NotionIcon },
  context7: { light: Context7, dark: Context7 },
  canva: { light: CanvaIcon, dark: CanvaIcon },
  browsermcp: { light: BrowserBlack, dark: BrowserWhite },
  gmail: { light: GoogleIcon, dark: GoogleIcon },
  'deep-research': { light: DeepBlack, dark: DeepWhite },
};

interface OverlayPlusMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onUpload: () => void;
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
}

const OverlayPlusMenu = ({ isOpen, onClose, onUpload, anchorRect, direction }: OverlayPlusMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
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

  const pinIcon = isDark ? PinWhite : PinBlack;
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-white/10' : 'hover:bg-white/30';

  const getMcpIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return null;
    return isDark ? icons.dark : icons.light;
  };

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
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-50 rounded-xl overflow-hidden overlay-animate-in
      backdrop-blur-2xl bg-white/15 dark:bg-[#1a1a1a]/80
      border border-white/20 dark:border-white/10 shadow-2xl
      flex flex-col pointer-events-auto
    ">
      <button
        onClick={() => { onUpload(); onClose(); }}
        className={`
          w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
          ${textColor} ${hoverColor} cursor-pointer
        `}
      >
        <img src={pinIcon} alt="Upload" className="w-5 h-5" />
        <span>Upload files</span>
      </button>

      {availableMcps.map((mcp) => {
        const icon = getMcpIcon(mcp.id);
        const isDisabled = mcp.available === false;
        return (
          <button
            key={mcp.id}
            onClick={() => !isDisabled && handleMcpClick(mcp.id)}
            disabled={isDisabled}
            className={`
              w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
              ${isDisabled ? 'opacity-40 cursor-not-allowed' : `${textColor} ${hoverColor} cursor-pointer`}
            `}
          >
            <img src={icon || (isDark ? WebWhite : WebBlack)} alt={mcp.name} className="w-5 h-5" />
            <span>{mcp.name}</span>
          </button>
        );
      })}
    </div>
  );
};

export default OverlayPlusMenu;
