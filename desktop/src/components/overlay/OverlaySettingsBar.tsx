import { useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useCowork } from '../../context/CoworkContext';
import NewChatWhite from '../../assets/new-chat-white.svg';
import NewChatBlack from '../../assets/new-chat-black.svg';
import ClosedEye from '../../assets/closed-eye.svg';
import ClosedEyeWhite from '../../assets/closed-eye-white.svg';
import OpenEye from '../../assets/open-eye.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import DesktopWhite from '../../assets/desktop-white.svg';
import DesktopBlack from '../../assets/desktop-black.svg';
import SearchWhite from '../../assets/search-white.svg';
import SearchBlack from '../../assets/search-black.svg';
import BuildIcon from '../../assets/build.svg';
import PlanIcon from '../../assets/plan.svg';
import OverlayConfirmDialog from './OverlayConfirmDialog';

interface OverlaySettingsBarProps {
  isVisible: boolean;
  showResponseBox: boolean;
  onToggleResponseBox: () => void;
  onSwitchToDesktop: () => void;
}

const OverlaySettingsBar = ({
  isVisible,
  showResponseBox,
  onToggleResponseBox,
  onSwitchToDesktop,
}: OverlaySettingsBarProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { coworkMode, setCoworkMode } = useCowork();
  const [showConfirm, setShowConfirm] = useState(false);

  const newChatIcon = isDark ? NewChatWhite : NewChatBlack;
  const eyeIcon = showResponseBox
    ? (isDark ? OpenEyeWhite : OpenEye)
    : (isDark ? ClosedEyeWhite : ClosedEye);
  const desktopIcon = isDark ? DesktopWhite : DesktopBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  const handleNewChat = () => {
    window.dispatchEvent(new CustomEvent('cowork-new-chat'));
  };

  const handleDesktopClick = () => {
    setShowConfirm(true);
  };

  const handleConfirmDesktop = () => {
    setShowConfirm(false);
    onSwitchToDesktop();
  };

  const iconBtnClass = `
    w-8 h-8 flex items-center justify-center rounded-full cursor-pointer
    transition-all duration-200
    hover:bg-white/15 dark:hover:bg-white/10
  `;

  if (!isVisible) return null;

  return (
    <>
      <div className="
        overlay-animate-in mt-2 flex items-center gap-1 px-2 py-1
        backdrop-blur-xl bg-white/10 dark:bg-[#1a1a1a]/70
        border border-white/15 dark:border-white/10
        shadow-2xl rounded-full
      ">
        {/* New Chat */}
        <button onClick={handleNewChat} className={iconBtnClass} title="New chat">
          <img src={newChatIcon} alt="New chat" className="w-4 h-4" />
        </button>

        {/* Eye Toggle */}
        <button onClick={onToggleResponseBox} className={iconBtnClass} title="Toggle response">
          <img src={eyeIcon} alt="Toggle response" className="w-4 h-4" />
        </button>

        {/* Desktop Switch */}
        <button onClick={handleDesktopClick} className={iconBtnClass} title="Desktop mode">
          <img src={desktopIcon} alt="Desktop" className="w-4 h-4" />
        </button>

        {/* Search (placeholder) */}
        <button className={`${iconBtnClass} opacity-40`} title="Search">
          <img src={searchIcon} alt="Search" className="w-4 h-4" />
        </button>

        {/* Build Mode */}
        <button
          onClick={() => setCoworkMode('build')}
          className={`${iconBtnClass} ${coworkMode === 'build' ? 'bg-white/20 dark:bg-white/10' : 'opacity-50'}`}
          title="Build mode"
        >
          <img src={BuildIcon} alt="Build" className="w-4 h-4" />
        </button>

        {/* Plan Mode */}
        <button
          onClick={() => setCoworkMode('plan')}
          className={`${iconBtnClass} ${coworkMode === 'plan' ? 'bg-white/20 dark:bg-white/10' : 'opacity-50'}`}
          title="Plan mode"
        >
          <img src={PlanIcon} alt="Plan" className="w-4 h-4" />
        </button>
      </div>

      <OverlayConfirmDialog
        isOpen={showConfirm}
        onConfirm={handleConfirmDesktop}
        onCancel={() => setShowConfirm(false)}
      />
    </>
  );
};

export default OverlaySettingsBar;
