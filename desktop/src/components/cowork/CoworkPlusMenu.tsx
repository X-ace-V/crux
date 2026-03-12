import { useEffect, useRef } from 'react';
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
import type { MCPInfo } from '../../types/cowork';
import BrowserWhite from '../../assets/browser-white.svg';
import BrowserBlack from '../../assets/browser-black.svg';
import DeepBlack from '../../assets/deep-black.svg';
import DeepWhite from '../../assets/deep-white.svg';
import useIsMobile from '../../hooks/useIsMobile';

interface CoworkPlusMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onUpload: () => void;
  onSelectMcp: (mcpId: string) => void;
  availableMcps: MCPInfo[];
}

// Icon mapping for MCPs
const MCP_ICONS: Record<string, { light: string; dark: string }> = {
  github: { light: GithubIcon, dark: GithubDarkIcon },
  notion: { light: NotionDarkIcon, dark: NotionIcon },
  context7: { light: Context7, dark: Context7 },
  canva: { light: CanvaIcon, dark: CanvaIcon },
  browsermcp: { light: BrowserBlack, dark: BrowserWhite },
  gmail: { light: GoogleIcon, dark: GoogleIcon },
  'deep-research': { light: DeepBlack, dark: DeepWhite },
};

const CoworkPlusMenu = ({
  isOpen,
  onClose,
  onUpload,
  onSelectMcp,
  availableMcps
}: CoworkPlusMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isMobile = useIsMobile();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen || isMobile) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose, isMobile]);

  if (!isOpen) return null;

  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]/10' : 'border-[#C0B6B6]/10';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-[#3B3B3B]' : 'hover:bg-[#E6FADE]';

  const pinIcon = isDark ? PinWhite : PinBlack;

  const handleUploadClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onUpload();
    onClose();
  };

  const handleMcpClick = (mcpId: string) => {
    onSelectMcp(mcpId);
    onClose();
  };

  const getMcpIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return null;
    return isDark ? icons.dark : icons.light;
  };

  const menuItems = (
    <>
      {/* Upload Files Option */}
      <button
        onClick={handleUploadClick}
        className={`
          w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
          ${textColor} ${hoverColor} cursor-pointer
        `}
      >
        <img src={pinIcon} alt="Upload" className="w-5 h-5" />
        <span>Upload files</span>
      </button>

      {/* Available MCPs */}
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
    </>
  );

  // === MOBILE: Bottom Sheet ===
  if (isMobile) {
    return (
      <>
        {/* Backdrop */}
        <div
          className="fixed inset-0 bg-black/50 z-[70]"
          onClick={onClose}
        />

        {/* Bottom Sheet */}
        <div className={`
          fixed bottom-0 left-0 right-0 z-[75] rounded-t-2xl overflow-hidden
          ${containerBg} border-t-[0.5px] ${borderColor}
          animate-slide-up
        `}>
          {/* Handle bar */}
          <div className="flex justify-center pt-3 pb-1">
            <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-white/20' : 'bg-black/20'}`} />
          </div>

          {/* Header with X */}
          <div className="flex items-center justify-between px-4 pb-2">
            <span className={`text-sm font-medium font-family-satoshi ${textColor}`}>Add to chat</span>
            <button onClick={onClose} className="p-1 cursor-pointer opacity-60 hover:opacity-100 transition-opacity">
              <svg width="16" height="16" viewBox="0 0 16 16" className={textColor}>
                <line stroke="currentColor" strokeWidth="1.5" x1="2" y1="2" x2="14" y2="14" />
                <line stroke="currentColor" strokeWidth="1.5" x1="14" y1="2" x2="2" y2="14" />
              </svg>
            </button>
          </div>

          {/* Divider */}
          <div className={`border-b-[0.5px] ${borderColor}`} />

          {/* Menu Items */}
          <div className="max-h-[60vh] overflow-y-auto custom-scrollbar pb-6">
            {menuItems}
          </div>
        </div>
      </>
    );
  }

  // === DESKTOP: Popup ===
  return (
    <div ref={menuRef} className={`
      absolute bottom-15 left-2.5 w-50 z-50 rounded-xl overflow-y-auto max-h-72 custom-scrollbar
      flex flex-col shadow-lg border-[0.5px]
      ${containerBg} ${borderColor}
    `}>
      {menuItems}
    </div>
  );
};

export default CoworkPlusMenu;
