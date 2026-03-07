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
import WorkspaceWhite from '../../assets/workspace-white.svg';
import BuildIcon from '../../assets/build.svg';
import PlanIcon from '../../assets/plan.svg';
import OverlayConfirmDialog from './OverlayConfirmDialog';

interface OverlaySettingsBarProps {
  isVisible: boolean;
  showResponseBox: boolean;
  onToggleResponseBox: () => void;
  onSwitchToDesktop: () => void;
  onFolderStatus?: (status: string | null) => void;
  isScreenViewing?: boolean;
  onToggleScreenViewing?: () => void;
}

const OverlaySettingsBar = ({
  isVisible,
  showResponseBox,
  onToggleResponseBox,
  onSwitchToDesktop,
  onFolderStatus,
  isScreenViewing = false,
  onToggleScreenViewing,
}: OverlaySettingsBarProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { coworkMode, setCoworkMode, isFolderConnected, connectFolder, disconnectFolder } = useCowork();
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

  const handleWorkspaceClick = async () => {
    if (isFolderConnected) {
      onFolderStatus?.('Disconnecting...');
      disconnectFolder();
      // Start a new chat so the agent loses old folder context
      window.dispatchEvent(new CustomEvent('cowork-new-chat'));
      setTimeout(() => onFolderStatus?.(null), 800);
    } else {
      if (window.electronAPI?.selectFolder) {
        const folder = await window.electronAPI.selectFolder();
        if (folder) {
          onFolderStatus?.('Connecting...');
          await connectFolder(folder.path, folder.name);
          onFolderStatus?.(null);
        }
      }
    }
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
        rounded-full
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

        {/* Screen View Mode */}
        <button
          onClick={onToggleScreenViewing}
          className={iconBtnClass}
          title={isScreenViewing ? 'Stop screen viewing' : 'Start screen viewing'}
        >
          <span
            className="text-[10px] font-bold font-family-satoshi select-none"
            style={isScreenViewing
              ? { color: '#4dd0e1', filter: 'drop-shadow(0 0 4px #4dd0e1)' }
              : { color: isDark ? 'rgba(255,255,255,0.5)' : 'rgba(61,61,58,0.5)' }
            }
          >
            Vw
          </span>
        </button>

        {/* Workspace / Folder connect */}
        <button onClick={handleWorkspaceClick} className={iconBtnClass} title={isFolderConnected ? 'Disconnect folder' : 'Connect folder'}>
          <img
            src={WorkspaceWhite}
            alt="Workspace"
            className="w-4 h-4"
            style={isFolderConnected ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' } : undefined}
          />
        </button>

        {/* Build Mode */}
        <button
          onClick={() => setCoworkMode('build')}
          className={iconBtnClass}
          title="Build mode"
        >
          <img
            src={BuildIcon}
            alt="Build"
            className="w-4 h-4"
            style={coworkMode === 'build' ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' } : { opacity: 0.5 }}
          />
        </button>

        {/* Plan Mode */}
        <button
          onClick={() => setCoworkMode('plan')}
          className={iconBtnClass}
          title="Plan mode"
        >
          <img
            src={PlanIcon}
            alt="Plan"
            className="w-4 h-4"
            style={coworkMode === 'plan' ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' } : { opacity: 0.5 }}
          />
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
