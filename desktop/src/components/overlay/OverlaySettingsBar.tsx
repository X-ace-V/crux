import { useState, useRef, useEffect, memo} from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useLiveAssistContextOptional } from '../../context/LiveAssistContext';
import { useCloudStatus } from '../../hooks/useCloudStatus';
import NewChatWhite from '../../assets/new-chat-white.svg';
import TabIcon from '../../assets/tab.svg';
import ChevronDownWhite from '../../assets/chevron-down-white.svg';
import DesktopWhite from '../../assets/desktop-white.svg';
import SearchWhite from '../../assets/search-white.svg';
import AppearanceWhite from '../../assets/appearance-white.svg';
import WorkspaceWhite from '../../assets/workspace-white.svg';
import BashWhite from '../../assets/bash-white.svg';
import BrainWhite from '../../assets/brain-white.svg';
import BuildIcon from '../../assets/build.svg';
import PlanIcon from '../../assets/plan.svg';
import PersonaIcon from '../../assets/persona.svg';
import CursorIcon from '../../assets/cursor.svg';
import EraseIcon from '../../assets/erase.svg';
import SpeakerIcon from '../../assets/speak.svg';
import LocalWhite from '../../assets/local-white.svg';
import CloudWhite from '../../assets/cloud-white.svg';
import OverlayConfirmDialog from './OverlayConfirmDialog';
import OverlaySearchModal from './OverlaySearchModal';
import OverlayOverflowMenu, { type OverlayOverflowSection } from './OverlayOverflowMenu';

// Blue tint used across this bar to mark an active/selected control.
const BLUE_FILTER = 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)';

interface OverlaySettingsBarProps {
  isVisible: boolean;
  showResponseBox: boolean;
  onToggleResponseBox: () => void;
  onSwitchToDesktop: () => void;
  onFolderStatus?: (status: string | null) => void;
  hasMessages?: boolean;
  /** Current level, e.g. "Medium". Undefined hides the Reasoning row (model
   *  has no reasoning, so there is nothing to pick). */
  reasoningEffortLabel?: string;
  /** The pill owns ReasoningEffortMenu/BashModeMenu; these hand it the row rect
   *  to anchor them to. */
  onOpenReasoningMenu?: (anchorRect: DOMRect) => void;
  onOpenBashMenu?: (anchorRect: DOMRect) => void;
  position?: 'below' | 'above';
  onDialogChange?: (open: boolean) => void;
}

const rowIcon = (src: string, style?: React.CSSProperties) => (
  <img src={src} alt="" className="w-4 h-4" style={style} />
);

const ClusterSeparator = () => <div className="w-px h-4 bg-white/20 shrink-0" />;

const OverlaySettingsBar = ({
  isVisible,
  showResponseBox,
  onToggleResponseBox,
  onSwitchToDesktop,
  onFolderStatus,
  hasMessages = false,
  reasoningEffortLabel,
  onOpenReasoningMenu,
  onOpenBashMenu,
  position = 'below',
  onDialogChange,
}: OverlaySettingsBarProps) => {
  const { workspaceMode, setWorkspaceMode, isFolderConnected, folderName, connectFolder, disconnectFolder, isAgentWorking, runtime, setRuntime, messages, bashMode } = useWorkspace();
  const liveAssist = useLiveAssistContextOptional();
  const { cloudOnline } = useCloudStatus();
  const [showConfirm, setShowConfirm] = useState(false);
  const [isOverflowOpen, setIsOverflowOpen] = useState(false);
  const overflowBtnRef = useRef<HTMLButtonElement>(null);

  // Anything popped out of the bar has to keep the pill's hover state pinned,
  // otherwise moving the mouse into it hides the bar underneath.
  useEffect(() => {
    onDialogChange?.(isOverflowOpen || showConfirm);
  }, [isOverflowOpen, showConfirm, onDialogChange]);

  // Runtime (local/cloud) is selectable only while the chat is empty; once the
  // session has messages it's pinned to its origin — switching needs a new chat.
  const isSessionEmpty = (messages?.length ?? 0) === 0;

  const liveActive = liveAssist?.isLive ?? false;

  // One thread, so one "new chat": reset the typed lane and, when voice is on,
  // roll the live session too (the backend drops it if empty).
  const handleNewChat = () => {
    window.dispatchEvent(new CustomEvent('workspace-new-chat'));
    if (liveActive && liveAssist) liveAssist.newSession();
  };

  const [searchOpen, setSearchOpen] = useState(false);
  const handleSearchClick = () => setSearchOpen(true);
  const handleSearchClose = () => setSearchOpen(false);

  const handleDesktopClick = () => {
    if (isAgentWorking) return;
    setShowConfirm(true);
  };

  const handleConfirmDesktop = () => {
    setShowConfirm(false);
    onSwitchToDesktop();
  };

  const handleWorkspaceClick = async () => {
    if (isFolderConnected) {
      onFolderStatus?.('Disconnecting');
      disconnectFolder();
      window.dispatchEvent(new CustomEvent('workspace-new-chat'));
      setTimeout(() => onFolderStatus?.(null), 800);
    } else {
      if (window.electronAPI?.selectFolder) {
        const folder = await window.electronAPI.selectFolder();
        if (folder) {
          onFolderStatus?.('Connecting');
          await connectFolder(folder.path, folder.name);
          onFolderStatus?.(null);
        }
      }
    }
  };

  const handleRuntimeCycle = () => {
    if (!isSessionEmpty || !cloudOnline) return;
    setRuntime(runtime === 'cloud' ? 'local' : 'cloud');
  };

  const handleTogglePersona = () => {
    if (!liveAssist) return;
    if (liveAssist.isEditingPersona) liveAssist.cancelEditingPersona();
    else liveAssist.startEditingPersona();
  };

  const runtimeLockedTitle = `Running on ${runtime === 'cloud' ? 'Cloud' : 'Local'}, start a new chat to switch`;
  const overflowSections: OverlayOverflowSection[] = [
    {
      caption: 'Session',
      rows: [
        ...(hasMessages
          ? [{
              id: 'responses',
              icon: rowIcon(TabIcon),
              label: showResponseBox ? 'Hide responses' : 'Show responses',
              state: (
                <img
                  src={ChevronDownWhite}
                  alt=""
                  className="w-3 h-3 opacity-60"
                  style={showResponseBox ? { transform: 'rotate(180deg)' } : undefined}
                />
              ),
              onClick: onToggleResponseBox,
            }]
          : []),
      ],
    },
    {
      caption: 'Workspace',
      rows: [
        {
          id: 'runtime',
          icon: rowIcon(runtime === 'cloud' ? CloudWhite : LocalWhite),
          label: 'Runtime',
          state: runtime === 'cloud' ? 'Cloud' : 'Local',
          disabled: !isSessionEmpty || !cloudOnline,
          title: !isSessionEmpty
            ? runtimeLockedTitle
            : (!cloudOnline ? 'Crux Cloud is offline' : 'Switch between this device and your Crux Cloud'),
          onClick: handleRuntimeCycle,
        },
        {
          id: 'mode',
          icon: rowIcon(workspaceMode === 'plan' ? PlanIcon : BuildIcon),
          label: 'Mode',
          state: workspaceMode === 'plan' ? 'Plan' : 'Build',
          title: 'Switch between Build and Plan',
          onClick: () => setWorkspaceMode(workspaceMode === 'plan' ? 'build' : 'plan'),
        },
      ],
    },
    {
      caption: 'Assistant',
      rows: [
        ...(liveAssist
          ? [{
              id: 'persona',
              icon: rowIcon(PersonaIcon, (liveAssist.currentPersona || liveAssist.isEditingPersona) ? { filter: BLUE_FILTER } : undefined),
              label: 'Persona',
              state: liveAssist.currentPersona ? 'Active' : 'Off',
              title: liveAssist.currentPersona ? 'Edit persona (active)' : 'Set persona',
              closeOnClick: true,
              onClick: handleTogglePersona,
            }]
          : []),
        ...(reasoningEffortLabel
          ? [{
              id: 'reasoning',
              icon: rowIcon(BrainWhite),
              label: 'Reasoning',
              state: reasoningEffortLabel,
              onClick: (rowRect: DOMRect) => onOpenReasoningMenu?.(rowRect),
            }]
          : []),
        {
          id: 'appearance',
          icon: rowIcon(AppearanceWhite),
          label: 'Appearance',
          title: 'Blur and tint of the overlay glass',
          closeOnClick: true,
          onClick: () => window.dispatchEvent(new CustomEvent('crux-toggle-overlay-appearance')),
        },
      ],
    },
    {
      caption: 'Live',
      rows: liveActive && liveAssist
        ? [
            {
              id: 'erase',
              icon: rowIcon(EraseIcon),
              label: 'Erase drawings',
              title: 'Wipe whatever the assistant drew on screen',
              closeOnClick: true,
              onClick: () => liveAssist.clearAnnotations(),
            },
            {
              id: 'cursor-lock',
              icon: rowIcon(CursorIcon, liveAssist.isCursorLocked ? { filter: BLUE_FILTER } : undefined),
              label: 'Cursor lock',
              state: liveAssist.isCursorLocked ? 'On' : 'Off',
              title: 'Freeze the cursor shape so screen-share viewers see no overlay interactions',
              onClick: () => liveAssist.toggleCursorLock(),
            },
          ]
        : [],
    },
  ];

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
        overlay-frost
        border border-white/15
        font-family-satoshi
        ${position === 'below' ? 'border-t-0' : 'border-b-0'}
        ${rounding}
      `}>
        {/* Session cluster */}
        <button onClick={handleNewChat} className={iconBtnClass} title="New chat">
          <img src={NewChatWhite} alt="New chat" className="w-4 h-4" />
        </button>

        <button
          onClick={handleSearchClick}
          className={iconBtnClass}
          title={liveActive ? 'Search live sessions' : 'Search conversations'}
        >
          <img src={SearchWhite} alt="Search" className="w-4 h-4" />
        </button>

        <ClusterSeparator />

        {/* Access cluster: the switches people reach for most, promoted out of
            the overflow menu — desktop hand-off, folder scope, bash policy. */}
        <button
          onClick={handleDesktopClick}
          disabled={isAgentWorking}
          className={`${iconBtnClass} ${isAgentWorking ? 'opacity-40 cursor-not-allowed' : ''}`}
          title={isAgentWorking ? 'Wait for the agent to finish before switching modes' : 'Open in desktop app'}
        >
          <img src={DesktopWhite} alt="Desktop app" className="w-4 h-4" />
        </button>

        <button
          onClick={() => void handleWorkspaceClick()}
          className={iconBtnClass}
          title={isFolderConnected ? `Disconnect ${folderName || 'folder'}` : 'Connect a folder'}
        >
          <img
            src={WorkspaceWhite}
            alt="Folder"
            className="w-4 h-4"
            style={isFolderConnected ? { filter: BLUE_FILTER } : undefined}
          />
        </button>

        <button
          onClick={(e) => onOpenBashMenu?.(e.currentTarget.getBoundingClientRect())}
          className={`${iconBtnClass} relative`}
          title={bashMode === 'full_access' ? 'Bash: full access - runs commands without asking' : 'Bash: no access - asks before each command'}
        >
          <img src={BashWhite} alt="Bash access" className="w-4 h-4" />
          <span
            className={`absolute bottom-0.5 right-0.5 w-1.5 h-1.5 rounded-full ${
              bashMode === 'full_access' ? 'bg-green-400' : 'bg-red-400'
            }`}
          />
        </button>

        {/* Voice cluster: gone without a live context. */}
        {liveAssist && (
          <>
            <ClusterSeparator />

            {/* Voice replies is a persisted preference, so it's settable before
                the mic is ever turned on. */}
            <button
              onClick={() => liveAssist.toggleTts()}
              className={iconBtnClass}
              title={liveAssist.ttsEnabled ? 'Voice replies on - click to read only' : 'Hear replies aloud'}
            >
              <img
                src={SpeakerIcon}
                alt="Voice replies"
                className="w-4 h-4"
                style={liveAssist.ttsEnabled ? { filter: BLUE_FILTER } : undefined}
              />
            </button>
          </>
        )}

        <ClusterSeparator />

        <button
          ref={overflowBtnRef}
          onClick={() => setIsOverflowOpen((open) => !open)}
          className={iconBtnClass}
          title="More settings"
        >
          <svg viewBox="0 0 16 16" fill="currentColor" className="w-4 h-4 text-white/80">
            <circle cx="3" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="13" cy="8" r="1.4" />
          </svg>
        </button>
      </div>

      <OverlayOverflowMenu
        isOpen={isOverflowOpen}
        onClose={() => setIsOverflowOpen(false)}
        sections={overflowSections}
        anchorRect={overflowBtnRef.current?.getBoundingClientRect() ?? null}
        direction={position === 'above' ? 'above' : 'below'}
      />

      <OverlayConfirmDialog
        isOpen={showConfirm}
        onConfirm={handleConfirmDesktop}
        onCancel={() => setShowConfirm(false)}
      />

      <OverlaySearchModal
        open={searchOpen}
        mode={liveActive ? 'live-assist' : 'normal'}
        onClose={handleSearchClose}
      />
    </>
  );
};

export default memo(OverlaySettingsBar);
