/**
 * Animated pill-shaped control bar for the Cowork feature.
 * Houses the plus-menu trigger, optional MCP icon, and build/plan mode toggle.
 * Expands smoothly on mount and grows wider when an MCP is selected.
 */

import { useState, useEffect, memo} from 'react';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import GithubIcon from '../../assets/github.svg';
import GithubDarkIcon from '../../assets/github-dark.svg';
import NotionIcon from '../../assets/notion-white.svg';
import NotionDarkIcon from '../../assets/notion-black.svg';
import Context7 from '../../assets/context7.svg';
import CalendarIcon from '../../assets/calendar.svg';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import CanvaIcon from '../../assets/canva.svg';
import GoogleIcon from '../../assets/google.svg';
import ExcalidrawIcon from '../../assets/Excalidraw.svg';
import StitchIcon from '../../assets/stitch.svg';
import FramerIcon from '../../assets/framer.svg';
import FramerDarkIcon from '../../assets/framer-dark.svg';
import RemotionIcon from '../../assets/remotion.png';
import BuildIcon from '../../assets/build.svg';
import PlanIcon from '../../assets/plan.svg';

interface CoworkCapsuleProps {
  isDark: boolean;
  mode: 'build' | 'plan';
  onToggleMode: () => void;
  onTogglePlusMenu: () => void;
  isPlusMenuOpen: boolean;
  selectedMcp: string | null;
  onRemoveMcp: () => void;
}

/** Light/dark icon pairs for each supported MCP — exported so other components can reuse. */
export const MCP_ICONS: Record<string, { light: string; dark: string; bg?: string }> = {
  github: { light: GithubIcon, dark: GithubDarkIcon },
  notion: { light: NotionDarkIcon, dark: NotionIcon },
  calendar: { light: CalendarIcon, dark: CalendarIcon },
  context7: { light: Context7, dark: Context7 },
  canva: { light: CanvaIcon, dark: CanvaIcon },
  gmail: { light: GoogleIcon, dark: GoogleIcon },
  excalidraw: { light: ExcalidrawIcon, dark: ExcalidrawIcon },
  stitch: { light: StitchIcon, dark: StitchIcon, bg: '#FFABF2' },
  framer: { light: FramerDarkIcon, dark: FramerIcon },
  remotion: { light: RemotionIcon, dark: RemotionIcon },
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
  const [isHoveringMcp, setIsHoveringMcp] = useState(false);

  // Delay expansion by one frame so the CSS transition actually animates
  useEffect(() => {
    const timer = setTimeout(() => setIsExpanded(true), 10);
    return () => clearTimeout(timer);
  }, []);

  const bgClass = isExpanded ? (isDark ? 'bg-accent-dark-surface' : 'bg-accent-tint') : 'bg-transparent';
  const dividerColor = isDark ? 'bg-white' : 'bg-black';
  const hoverCircleBg = isDark ? 'bg-[#212121]' : 'bg-[#FFFFFF]';

  const plusIcon = isDark ? PlusWhite : PlusBlack;

  // Capsule width grows in steps: collapsed → base → with MCP section
  const getWidthClass = () => {
    if (!isExpanded) return 'w-10';
    if (selectedMcp) return 'w-35'; // Plus + MCP + Mode icon
    return 'w-[100px]'; // Plus + Mode icon
  };

  const contentOpacity = isExpanded ? 'opacity-100 delay-100' : 'opacity-0 duration-200';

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

        {/* Plus-menu trigger (always visible, even when collapsed) */}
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

        {/* Content that fades in after the capsule expands */}
        <div className={`
          absolute left-10 top-0 right-0 h-full flex items-center
          transition-opacity ${contentOpacity}
        `}>

          <div className={`w-[0.5px] h-5 ${dividerColor} shrink-0`} />

          {/* Selected MCP icon — hovering reveals a close (X) button */}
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
                  ) : MCP_ICONS[selectedMcp]?.bg ? (
                    <div
                      className="w-5.5 h-5.5 rounded-md flex items-center justify-center"
                      style={{ backgroundColor: MCP_ICONS[selectedMcp].bg }}
                    >
                      <img src={getMcpIcon(selectedMcp)} alt={selectedMcp} className="w-3.5 h-3.5" />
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

              <div className={`w-[0.5px] h-5 ${dividerColor} shrink-0`} />
            </>
          )}

          {/* Build / Plan mode toggle — single icon button, click flips mode */}
          <div className="flex-1 h-full flex items-center justify-center min-w-0">
            <button
              onClick={onToggleMode}
              title={mode === 'build' ? 'Build mode (click to switch to Plan)' : 'Plan mode (click to switch to Build)'}
              className="w-full h-full flex items-center justify-center cursor-pointer hover:opacity-70 transition-opacity duration-200"
            >
              <img
                src={mode === 'build' ? BuildIcon : PlanIcon}
                alt={mode === 'build' ? 'Build' : 'Plan'}
                className={mode === 'build' ? 'w-4.5 h-4.5' : 'w-4 h-4'}
                style={isDark ? undefined : { filter: 'invert(1)' }}
              />
            </button>
          </div>

        </div>

      </div>
  );
};

export default memo(CoworkCapsule);
