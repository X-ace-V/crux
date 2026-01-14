import { useState, useEffect } from 'react';

// Icons - Plus/Close
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';

// Icons - Web/Search Modes
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import InstantWhite from '../../assets/instant-white.svg';
import InstantDark from '../../assets/instant-black.svg';
import AcademicWhite from '../../assets/academic-white.svg';
import AcademicDark from '../../assets/academic-black.svg';
import DeepWhite from '../../assets/deep-white.svg';
import DeepDark from '../../assets/deep-black.svg';
import FinanceWhite from '../../assets/finance-white.svg';
import FinanceDark from '../../assets/finance-black.svg';

// Agent Mode
import AgentWhite from '../../assets/agent-white.svg';
import AgentBlack from '../../assets/agent-black.svg';

interface WebSearchCapsuleProps {
  isDark: boolean;
  isMenuOpen: boolean;
  currentSearchMode: string;
  activeMode: string; 
  onToggleMenu: () => void;
  onCloseMode: () => void;
  onToggleSearchMenu: () => void;
}

const WebSearchCapsule = ({ 
    isDark, 
    isMenuOpen, 
    currentSearchMode,
    activeMode,
    onToggleMenu, 
    onCloseMode,
    onToggleSearchMenu 
}: WebSearchCapsuleProps) => {
  const [isHoveringWeb, setIsHoveringWeb] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  // 1. Enter Animation
  useEffect(() => {
    const timer = setTimeout(() => setIsExpanded(true), 10);
    return () => clearTimeout(timer);
  }, []);

  // 2. Exit Animation
  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExpanded(false); 
    setTimeout(() => {
      onCloseMode();
    }, 500); 
  };

  // --- Helpers ---
  const getSearchModeIcon = () => {
    switch (currentSearchMode) {
        case 'academic': return isDark ? AcademicWhite : AcademicDark;
        case 'deep': return isDark ? DeepWhite : DeepDark;
        case 'finance': return isDark ? FinanceWhite : FinanceDark;
        case 'instant':
        default: return isDark ? InstantWhite : InstantDark;
    }
  };

  // --- Styles ---
  const bgClass = isExpanded 
    ? (isDark ? 'bg-[#3B3B3B]' : 'bg-[#E6FADE]') 
    : 'bg-transparent';

  const dividerColor = isDark ? 'bg-[#575353]' : 'bg-[#FFFFFF]';
  const hoverCircleBg = isDark ? 'bg-[#212121]' : 'bg-[#FFFFFF]';
  
  const plusIcon = isDark ? PlusWhite : PlusBlack;
  const modeIcon = activeMode === 'agent' 
    ? (isDark ? AgentWhite : AgentBlack)
    : (isDark ? WebWhite : WebBlack);
  const closeIcon = plusIcon;
  const currentModeIcon = getSearchModeIcon();

  const widthClass = isExpanded ? (activeMode === 'web' ? 'w-35' : 'w-22.5') : 'w-10';
  const contentOpacity = isExpanded ? 'opacity-100 delay-100' : 'opacity-0 duration-200';

  return (
    <div className={`
      relative h-10 flex items-center overflow-hidden shrink-0 rounded-full
      ${widthClass} ${bgClass}
      transition-all duration-500 ease-[cubic-bezier(0.25,1,0.5,1)]
    `}>
      
      {/* 1. Left Section: Plus Button */}
      <div className="w-10 h-full flex items-center justify-center shrink-0 z-20">
        <button
          onClick={(e) => { e.stopPropagation(); onToggleMenu(); }}
          className="w-full h-full flex items-center justify-center cursor-pointer hover:opacity-70 transition-opacity"
        >
          <img
            src={plusIcon}
            alt="Menu"
            className={`w-5 h-5 transition-transform duration-200 ${isMenuOpen ? 'rotate-45' : ''}`}
          />
        </button>
      </div>

      {/* --- Animated Right Section --- */}
      <div className={`absolute left-10 top-0 flex items-center h-full transition-opacity ${contentOpacity}`}>
        
        {/* Divider 1 */}
        <div className={`w-[0.5px] h-7.5 ${dividerColor} shrink-0`} />

        {/* 2. Middle Section: Web Mode / Exit */}
        <div className="w-12.5 h-full flex items-center justify-center shrink-0">
          <button
            onClick={handleClose}
            onMouseEnter={() => setIsHoveringWeb(true)}
            onMouseLeave={() => setIsHoveringWeb(false)}
            className="w-full h-full flex items-center justify-center cursor-pointer"
          >
            {isHoveringWeb ? (
               <div className={`w-6.25 h-6.25 rounded-full flex items-center justify-center ${hoverCircleBg}`}>
                  <img src={closeIcon} alt="Close" className="w-5 h-5 transform rotate-45" />
               </div>
            ) : (
               <img src={modeIcon} alt={activeMode} className="w-5 h-5" />
            )}
          </button>
        </div>

        {/* MODIFIED: 3. Right Section - Only Render for Web Mode */}
        {activeMode === 'web' && (
          <>
            {/* Divider 2 */}
            <div className={`w-[0.5px] h-7.5 ${dividerColor} shrink-0`} />

            {/* Right Section: Search Mode Toggle */}
            <div className="w-12.5 h-full flex items-center justify-center shrink-0">
               <button
                 onClick={(e) => { e.stopPropagation(); onToggleSearchMenu(); }}
                 className="w-full h-full flex items-center justify-center cursor-pointer hover:opacity-70 transition-opacity"
               >
                  <img src={currentModeIcon} alt={currentSearchMode} className="w-5 h-5" />
               </button>
            </div>
          </>
        )}

      </div>

    </div>
  );
};

export default WebSearchCapsule;