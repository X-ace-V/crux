/**
 * Dropdown menu for adding MCPs and uploading files to the Workspace session.
 * Renders as a bottom sheet on mobile and an absolute-positioned dropdown on desktop.
 */

import { useEffect, useRef, useState, memo} from 'react';
import { useTheme } from '../../context/ThemeContext';
import { checkChromeBridgeHealth } from '../../api/workspaceApi';
import PinWhite from '../../assets/pin-white.svg';
import PinBlack from '../../assets/pin-black.svg';
import GithubIcon from '../../assets/github.svg';
import GithubDarkIcon from '../../assets/github-dark.svg';
import NotionIcon from '../../assets/notion-white.svg';
import NotionDarkIcon from '../../assets/notion-black.svg';
import Context7 from '../../assets/context7.svg';
import CanvaIcon from '../../assets/canva.svg';
import GoogleIcon from '../../assets/google.svg';
import ExcalidrawIcon from '../../assets/Excalidraw.svg';
import FramerIcon from '../../assets/framer.svg';
import FramerDarkIcon from '../../assets/framer-dark.svg';
import RemotionIcon from '../../assets/remotion.png';
import McpIdenticon from '../common/McpIdenticon';
import ChromeIcon from '../../assets/chrome.svg';
import ComputerUseIcon from '../../assets/computer-use.svg';
import PlaywrightIcon from '../../assets/playwright.svg';
import type { MCPInfo } from '../../types/workspace';
import useIsMobile from '../../hooks/useIsMobile';

interface WorkspacePlusMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onUpload: () => void;
  // Toggles an MCP into/out of the active set. Multiple may be selected — the
  // menu stays open between toggles so the user can pick several at once.
  onSelectMcp: (mcpId: string) => void;
  availableMcps: MCPInfo[];
  selectedMcpIds: string[];
}

/** Light/dark icon pairs for each supported MCP. */
export const MCP_ICONS: Record<string, { light: string; dark: string; bg?: string }> = {
  github: { light: GithubIcon, dark: GithubDarkIcon },
  notion: { light: NotionDarkIcon, dark: NotionIcon },
  context7: { light: Context7, dark: Context7 },
  canva: { light: CanvaIcon, dark: CanvaIcon },
  gmail: { light: GoogleIcon, dark: GoogleIcon },
  excalidraw: { light: ExcalidrawIcon, dark: ExcalidrawIcon },
  framer: { light: FramerDarkIcon, dark: FramerIcon },
  remotion: { light: RemotionIcon, dark: RemotionIcon },
  'chrome-browser': { light: ChromeIcon, dark: ChromeIcon },
  'computer-use': { light: ComputerUseIcon, dark: ComputerUseIcon },
  playwright: { light: PlaywrightIcon, dark: PlaywrightIcon },
};

const WorkspacePlusMenu = ({
  isOpen,
  onClose,
  onUpload,
  onSelectMcp,
  availableMcps,
  selectedMcpIds,
}: WorkspacePlusMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isMobile = useIsMobile();
  const menuRef = useRef<HTMLDivElement>(null);

  // While the menu is open, poll the shared browser-control lock so we can
  // block the Chrome connector when the extension is driving the browser.
  const [chromeBusyByExtension, setChromeBusyByExtension] = useState(false);
  useEffect(() => {
    if (!isOpen || !availableMcps.some((m) => m.id === 'chrome-browser')) {
      setChromeBusyByExtension(false);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const health = await checkChromeBridgeHealth();
      if (!cancelled) setChromeBusyByExtension(health.lock?.owner === 'extension');
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => { cancelled = true; clearInterval(id); };
  }, [isOpen, availableMcps]);

  // Close on outside click (desktop only — mobile uses a backdrop overlay instead)
  useEffect(() => {
    if (!isOpen || isMobile) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, isMobile, onClose]);

  if (!isOpen) return null;

  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]/10' : 'border-[#C0B6B6]/10';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-tint';

  const pinIcon = isDark ? PinWhite : PinBlack;

  const handleUploadClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onUpload();
    onClose();
  };

  // Multi-select: toggle and stay open. The user closes via outside click
  // (desktop) or the explicit close button / backdrop (mobile).
  const handleMcpClick = (mcpId: string) => {
    onSelectMcp(mcpId);
  };

  // Shared across both mobile and desktop renders
  // (inline MCP icon resolution happens below in the .map callback)
  const menuItems = (
    <>
      <button
        onClick={handleUploadClick}
        className={`
          w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
          ${textColor} ${hoverColor} cursor-pointer
        `}
      >
        <img src={pinIcon} alt="Upload" className="w-4 h-4" />
        <span>Upload files</span>
      </button>

      {availableMcps.map((mcp) => {
        const mcpConfig = MCP_ICONS[mcp.id];
        const icon = mcpConfig ? (isDark ? mcpConfig.dark : mcpConfig.light) : null;
        // Held by the extension right now: keep the row visible but block it,
        // with an info hint instead of the normal disabled fade. Not natively
        // `disabled` so the hover tooltip still fires.
        const lockedByExtension = mcp.id === 'chrome-browser' && chromeBusyByExtension;
        const nativeDisabled = mcp.available === false;
        const blocked = nativeDisabled || lockedByExtension;
        const isSelected = selectedMcpIds.includes(mcp.id);

        return (
          <button
            key={mcp.id}
            onClick={() => !blocked && handleMcpClick(mcp.id)}
            disabled={nativeDisabled}
            aria-disabled={blocked}
            title={lockedByExtension ? 'Chrome is being used by the extension. Turn it off there to use it here.' : undefined}
            className={`
              w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
              ${nativeDisabled ? 'opacity-40 cursor-not-allowed' : lockedByExtension ? `${textColor} cursor-not-allowed` : `${textColor} ${hoverColor} cursor-pointer`}
              ${isSelected && !blocked ? (isDark ? 'bg-accent-dark-tint' : 'bg-accent-tint') : ''}
            `}
          >
            {!mcpConfig ? (
              <McpIdenticon seed={mcp.id || mcp.name} size={16} padding={0.12} className={`shrink-0 ${lockedByExtension ? 'opacity-40' : ''}`} />
            ) : mcpConfig.bg ? (
              <div className={`w-4.5 h-4.5 rounded flex items-center justify-center shrink-0 ${lockedByExtension ? 'opacity-40' : ''}`} style={{ backgroundColor: mcpConfig.bg }}>
                <img src={icon!} alt={mcp.name} className="w-3 h-3" />
              </div>
            ) : (
              <img src={icon!} alt={mcp.name} className={`w-4 h-4 ${lockedByExtension ? 'opacity-40' : ''}`} />
            )}
            <span className={`flex-1 text-left ${lockedByExtension ? 'opacity-40' : ''}`}>{mcp.name}</span>
            {lockedByExtension ? (
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="shrink-0 opacity-50"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v4" />
                <path d="M12 8h.01" />
              </svg>
            ) : isSelected && (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
                <path d="M2 6.5L4.5 9L10 3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        );
      })}
    </>
  );

  // ── Mobile: full-width bottom sheet with backdrop ──
  if (isMobile) {
    return (
      <>
        <div
          className="fixed inset-0 bg-black/50 z-70"
          onClick={onClose}
        />

        <div className={`
          fixed bottom-0 left-0 right-0 z-75 rounded-t-2xl overflow-hidden
          ${containerBg} border-t-[0.5px] ${borderColor}
          animate-slide-up
        `}>
          <div className="flex justify-center pt-3 pb-1">
            <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-white/20' : 'bg-black/20'}`} />
          </div>

          <div className="flex items-center justify-between px-4 pb-2">
            <span className={`text-sm font-medium font-family-satoshi ${textColor}`}>Add to chat</span>
            <button onClick={onClose} className="p-1 cursor-pointer opacity-60 hover:opacity-100 transition-opacity">
              <svg width="16" height="16" viewBox="0 0 16 16" className={textColor}>
                <line stroke="currentColor" strokeWidth="1.5" x1="2" y1="2" x2="14" y2="14" />
                <line stroke="currentColor" strokeWidth="1.5" x1="14" y1="2" x2="2" y2="14" />
              </svg>
            </button>
          </div>

          <div className={`border-b-[0.5px] ${borderColor}`} />

          <div className="max-h-[60vh] overflow-y-auto custom-scrollbar pb-6">
            {menuItems}
          </div>
        </div>
      </>
    );
  }

  // ── Desktop / Tablet: compact dropdown anchored to the capsule ──
  return (
    <div ref={menuRef} className={`
      absolute bottom-15 left-2.5 w-44 z-50 rounded-xl overflow-y-auto max-h-72 custom-scrollbar
      flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px]
      ${containerBg} ${borderColor}
    `}>
      {menuItems}
    </div>
  );
};

export default memo(WorkspacePlusMenu);
