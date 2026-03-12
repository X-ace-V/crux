import { useState, useEffect } from 'react';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import GithubIcon from '../../assets/github.svg';
import GithubDarkIcon from '../../assets/github-dark.svg';
import NotionIcon from '../../assets/notion-white.svg';
import NotionDarkIcon from '../../assets/notion-black.svg';
import CalendarIcon from '../../assets/calendar.svg';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import CanvaIcon from '../../assets/canva.svg';
import GoogleIcon from '../../assets/google.svg';
import BrowserWhite from '../../assets/browser-white.svg';
import BrowserBlack from '../../assets/browser-black.svg';
import DeepBlack from '../../assets/deep-black.svg';
import DeepWhite from '../../assets/deep-white.svg';

interface CoworkCapsuleProps {
  isDark: boolean;
  mode: 'build' | 'plan';
  onToggleMode: () => void;
  onTogglePlusMenu: () => void;
  isPlusMenuOpen: boolean;
  selectedMcp: string | null;
  onRemoveMcp: () => void;
}

// Icon mapping for MCPs
export const MCP_ICONS: Record<string, { light: string; dark: string }> = {
  github: { light: GithubIcon, dark: GithubDarkIcon },
  notion: { light: NotionDarkIcon, dark: NotionIcon },
  calendar: { light: CalendarIcon, dark: CalendarIcon },
  context7: { light: WebBlack, dark: WebWhite },
  canva: { light: CanvaIcon, dark: CanvaIcon },
  browsermcp: { light: BrowserBlack, dark: BrowserWhite },
  gmail: { light: GoogleIcon, dark: GoogleIcon },
  'deep-research': { light: DeepBlack, dark: DeepWhite },
};

const CoworkCapsule = ({
  isDark,
  mode,
  onToggleMode,
  onTogglePlusMenu,
  isPlusMenuOpen,
  selectedMcp,
  onRemoveMcp
}: CoworkCapsuleProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isHoveringText, setIsHoveringText] = useState(false);
  const [isHoveringMcp, setIsHoveringMcp] = useState(false);

  // Animation on mount
  useEffect(() => {
    const timer = setTimeout(() => setIsExpanded(true), 10);
    return () => clearTimeout(timer);
  }, []);

  // --- Styles ---
  const bgClass = isExpanded ? (isDark ? 'bg-accent-dark' : 'bg-accent-tint') : 'bg-transparent';
  const dividerColor = isDark ? 'bg-[#575353]' : 'bg-[#FFFFFF]';
  const hoverCircleBg = isDark ? 'bg-[#212121]' : 'bg-[#FFFFFF]';

  const plusIcon = isDark ? PlusWhite : PlusBlack;

  // Width depends on whether MCP is selected
  const getWidthClass = () => {
    if (!isExpanded) return 'w-10';
    if (selectedMcp) return 'w-35'; // Plus + MCP + Mode
    return 'w-[100px]'; // Plus + Mode
  };

  const contentOpacity = isExpanded ? 'opacity-100 delay-100' : 'opacity-0 duration-200';

  const label = mode.charAt(0).toUpperCase() + mode.slice(1);

  const getMcpIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return isDark ? WebWhite : WebBlack;
    return isDark ? icons.dark : icons.light;
  };

  const handleMcpClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    onRemoveMcp();
  };

  const handlePlusClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTogglePlusMenu();
  };

  return (
    <div className={`
        relative h-10 flex items-center overflow-hidden shrink-0 rounded-full
        ${getWidthClass()} ${bgClass}
        transition-all duration-500 ease-[cubic-bezier(0.25,1,0.5,1)]
      `}>

        {/* Left Section: Plus Icon */}
        <div className="w-10 h-full flex items-center justify-center shrink-0 z-20">
          <button
            onClick={handlePlusClick}
            className="w-full h-full flex items-center justify-center cursor-pointer hover:opacity-70 transition-opacity"
          >
            <img
              src={plusIcon}
              alt="Menu"
              className={`w-5 h-5 transition-transform duration-200 ${isPlusMenuOpen ? 'rotate-45' : ''}`}
            />
          </button>
        </div>

        {/* --- Animated Right Section --- */}
        <div className={`
          absolute left-10 top-0 right-0 h-full flex items-center
          transition-opacity ${contentOpacity}
        `}>

          {/* Divider */}
          <div className={`w-[0.5px] h-7.5 ${dividerColor} shrink-0`} />

          {/* MCP Section (if selected) */}
          {selectedMcp && (
            <>
              <div className="w-12.5 h-full flex items-center justify-center shrink-0">
                <button
                  onClick={handleMcpClose}
                  onMouseEnter={() => setIsHoveringMcp(true)}
                  onMouseLeave={() => setIsHoveringMcp(false)}
                  className="w-full h-full flex items-center justify-center cursor-pointer"
                >
                  {isHoveringMcp ? (
                    <div className={`w-6.25 h-6.25 rounded-full flex items-center justify-center ${hoverCircleBg}`}>
                      <img src={plusIcon} alt="Close" className="w-5 h-5 transform rotate-45" />
                    </div>
                  ) : (
                    <img
                      src={getMcpIcon(selectedMcp)}
                      alt={selectedMcp}
                      className="w-5 h-5"
                    />
                  )}
                </button>
              </div>

              {/* Divider after MCP */}
              <div className={`w-[0.5px] h-7.5 ${dividerColor} shrink-0`} />
            </>
          )}

          {/* Right Section: Text Mode Toggle */}
          <div className="flex-1 h-full flex items-center justify-center min-w-0">
            <button
              onClick={onToggleMode}
              onMouseEnter={() => setIsHoveringText(true)}
              onMouseLeave={() => setIsHoveringText(false)}
              className="w-full h-full flex items-center justify-center cursor-pointer px-1"
            >
              <span className={`
                text-md font-medium select-none whitespace-nowrap
                ${isDark ? 'text-white' : 'text-black'}
                ${isHoveringText ? 'opacity-70' : 'opacity-100'}
                transition-opacity duration-200
              `}>
                {label}
              </span>
            </button>
          </div>

        </div>

      </div>
  );
};

export default CoworkCapsule;
