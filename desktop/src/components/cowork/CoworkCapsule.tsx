import { useState, useEffect } from 'react';
import ClipWhite from '../../assets/pin-white.svg';
import ClipBlack from '../../assets/pin-black.svg';

interface CoworkCapsuleProps {
  isDark: boolean;
  mode: 'build' | 'plan';
  onToggleMode: () => void;
  onUpload: () => void;
}

const CoworkCapsule = ({ isDark, mode, onToggleMode, onUpload }: CoworkCapsuleProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isHoveringText, setIsHoveringText] = useState(false);

  // Animation on mount
  useEffect(() => {
    const timer = setTimeout(() => setIsExpanded(true), 10);
    return () => clearTimeout(timer);
  }, []);

  // --- Styles ---
  const bgClass = isExpanded ? (isDark ? 'bg-[#3B3B3B]' : 'bg-[#E6FADE]') : 'bg-transparent';
  const dividerColor = isDark ? 'bg-[#575353]' : 'bg-[#FFFFFF]';
  
  // Icon
  const clipIcon = isDark ? ClipWhite : ClipBlack;

  const widthClass = isExpanded ? 'w-[100px]' : 'w-10'; 
  const contentOpacity = isExpanded ? 'opacity-100 delay-100' : 'opacity-0 duration-200';
  
  const label = mode.charAt(0).toUpperCase() + mode.slice(1);

  return (
    <div className={`
      relative h-10 flex items-center overflow-hidden shrink-0 rounded-full
      ${widthClass} ${bgClass}
      transition-all duration-500 ease-[cubic-bezier(0.25,1,0.5,1)]
    `}>
      
      {/* Left Section: Clip Icon (Upload) */}
      <div className="w-10 h-full flex items-center justify-center shrink-0 z-20">
        <button
          onClick={(e) => { e.stopPropagation(); onUpload(); }}
          className="w-full h-full flex items-center justify-center cursor-pointer hover:opacity-70 transition-opacity"
        >
          <img
            src={clipIcon}
            alt="Upload"
            className="w-5 h-5"
          />
        </button>
      </div>

      {/* --- Animated Right Section --- */}
      {/* [UPDATED] Replaced w-full with right-0 to fix centering issue */}
      <div className={`
        absolute left-10 top-0 right-0 h-full flex items-center 
        transition-opacity ${contentOpacity}
      `}>
        
        {/* Divider */}
        <div className={`w-[0.5px] h-7.5 ${dividerColor} shrink-0`} />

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