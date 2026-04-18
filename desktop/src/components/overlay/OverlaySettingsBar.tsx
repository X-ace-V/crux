import { useState, memo} from 'react';
import { useCowork } from '../../context/CoworkContext';
import { useLiveAssistContextOptional } from '../../context/LiveAssistContext';
import NewChatWhite from '../../assets/new-chat-white.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import TabIcon from '../../assets/tab.svg';
import DesktopWhite from '../../assets/desktop-white.svg';
import SearchWhite from '../../assets/search-white.svg';
import WorkspaceWhite from '../../assets/workspace-white.svg';
import BuildIcon from '../../assets/build.svg';
import PlanIcon from '../../assets/plan.svg';
import StreamWhite from '../../assets/stream-white.svg';
import OverlayConfirmDialog from './OverlayConfirmDialog';

interface OverlaySettingsBarProps {
  isVisible: boolean;
  showResponseBox: boolean;
  onToggleResponseBox: () => void;
  onSwitchToDesktop: () => void;
  onFolderStatus?: (status: string | null) => void;
  isScreenViewing?: boolean;
  onToggleScreenViewing?: () => void;
  hasMessages?: boolean;
  position?: 'below' | 'above';
  onDialogChange?: (open: boolean) => void;
}

const OverlaySettingsBar = ({
  isVisible,
  showResponseBox,
  onToggleResponseBox,
  onSwitchToDesktop,
  onFolderStatus,
  isScreenViewing = false,
  onToggleScreenViewing,
  hasMessages = false,
  position = 'below',
  onDialogChange,
}: OverlaySettingsBarProps) => {
  const { coworkMode, setCoworkMode, isFolderConnected, connectFolder, disconnectFolder, isAgentWorking } = useCowork();
  const liveAssist = useLiveAssistContextOptional();
  const [showConfirm, setShowConfirm] = useState(false);

  const liveActive = liveAssist?.isLive ?? false;
  const liveState = liveAssist?.state ?? 'idle';

  const handleLiveAssistToggle = async () => {
    if (!liveAssist) return;
    // Pre-flight: if no key for any of our 5 supported providers, refuse to
    // toggle on. The hook also surfaces an error toast so the user sees why.
    if (!liveAssist.isLive && liveAssist.noKey) {
      // Re-trigger the error so it shows even if previously dismissed.
      await liveAssist.start();
      return;
    }
    try {
      await liveAssist.toggle();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[OverlaySettingsBar] live-assist toggle failed', err);
    }
  };

  const handleNewChat = () => {
    window.dispatchEvent(new CustomEvent('cowork-new-chat'));
  };

  const handleDesktopClick = () => {
    if (isAgentWorking) return;
    setShowConfirm(true);
    onDialogChange?.(true);
  };

  const handleConfirmDesktop = () => {
    setShowConfirm(false);
    onDialogChange?.(false);
    onSwitchToDesktop();
  };

  const handleWorkspaceClick = async () => {
    if (isFolderConnected) {
      onFolderStatus?.('Disconnecting...');
      disconnectFolder();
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
    w-6 h-6 flex items-center justify-center rounded-full cursor-pointer
    transition-all duration-200
    hover:bg-white/15
  `;

  if (!isVisible) return null;

  // Flat top + rounded bottom when below pill, flat bottom + rounded top when above pill
  const rounding = position === 'below'
    ? 'rounded-t-none rounded-b-xl'
    : 'rounded-b-none rounded-t-xl';

  return (
    <>
      <div className={`
        w-fit flex items-center gap-1.5 px-1.5 py-0.5
        bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
        border border-white/15
        ${position === 'below' ? 'border-t-0' : 'border-b-0'}
        ${rounding}
      `}>
        {/* New Chat */}
        <button onClick={handleNewChat} className={iconBtnClass} title="New chat">
          <img src={NewChatWhite} alt="New chat" className="w-4 h-4" />
        </button>

        {/* Tab Toggle (response box) — only visible when messages exist */}
        {hasMessages && (
          <button onClick={onToggleResponseBox} className={iconBtnClass} title="Toggle response">
            <img
              src={TabIcon}
              alt="Toggle response"
              className="w-4 h-4"
              style={showResponseBox
                ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
                : undefined
              }
            />
          </button>
        )}

        {/* Desktop Switch — disabled while agent works */}
        <button
          onClick={handleDesktopClick}
          disabled={isAgentWorking}
          className={`${iconBtnClass} ${isAgentWorking ? 'opacity-30 cursor-not-allowed hover:bg-transparent' : ''}`}
          title={isAgentWorking ? 'Wait for the agent to finish before switching modes' : 'Desktop mode'}
        >
          <img src={DesktopWhite} alt="Desktop" className="w-4 h-4" />
        </button>

        {/* Search (placeholder) */}
        <button className={`${iconBtnClass} opacity-40`} title="Search">
          <img src={SearchWhite} alt="Search" className="w-4 h-4" />
        </button>

        {/* Screen View Mode */}
        <button
          onClick={onToggleScreenViewing}
          className={iconBtnClass}
          title={isScreenViewing ? 'Stop screen viewing' : 'Start screen viewing'}
        >
          <img
            src={OpenEyeWhite}
            alt="Screen viewing"
            className="w-4 h-4"
            style={isScreenViewing
              ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
              : undefined
            }
          />
        </button>

        {/* Live Assist Mode — always-on listener + screen-aware hints */}
        {liveAssist && (
          <button
            onClick={handleLiveAssistToggle}
            className={`${iconBtnClass} relative`}
            title={liveActive
              ? `Stop Live Assist${liveState === 'reconnecting' ? ' (reconnecting…)' : ''}`
              : 'Start Live Assist'}
          >
            <img
              src={StreamWhite}
              alt="Live assist"
              className="w-4 h-4"
              style={liveActive
                ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
                : undefined}
            />
            {liveActive && (
              <span
                className={`absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ${
                  liveState === 'listening' ? 'bg-red-500 animate-pulse'
                    : liveState === 'reconnecting' ? 'bg-yellow-400 animate-pulse'
                    : 'bg-blue-500'
                }`}
              />
            )}
          </button>
        )}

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
        onCancel={() => { setShowConfirm(false); onDialogChange?.(false); }}
      />
    </>
  );
};

export default memo(OverlaySettingsBar);
