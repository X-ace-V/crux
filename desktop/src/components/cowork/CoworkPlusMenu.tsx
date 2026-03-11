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
import DeepBlack from '..s/../assets/deep-black.svg';
import DeepWhite from '../../assets/deep-white.svg';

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
  const menuRef = useRef<HTMLDivElement>(null);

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

  return (
      <div ref={menuRef} className={`
        absolute bottom-15 left-2.5 w-50 z-50 rounded-xl overflow-y-auto max-h-72 custom-scrollbar
        flex flex-col shadow-lg border-[0.5px]
        ${containerBg} ${borderColor}
      `}>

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

      </div>
  );
};

export default CoworkPlusMenu;
