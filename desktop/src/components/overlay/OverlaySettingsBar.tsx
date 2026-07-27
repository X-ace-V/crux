import { useState, memo} from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useLiveAssistContextOptional } from '../../context/LiveAssistContext';
import { useCloudStatus } from '../../hooks/useCloudStatus';
import { modelSupportsVision } from '../chat/ModelSelectMenu';
import NewChatWhite from '../../assets/new-chat-white.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import TabIcon from '../../assets/tab.svg';
import DesktopWhite from '../../assets/desktop-white.svg';
import SearchWhite from '../../assets/search-white.svg';
import AppearanceWhite from '../../assets/appearance-white.svg';
import WorkspaceWhite from '../../assets/workspace-white.svg';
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

// Blue tint used across this bar to mark an active/selected control.
const BLUE_FILTER = 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)';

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
  const { workspaceMode, setWorkspaceMode, isFolderConnected, connectFolder, disconnectFolder, isAgentWorking, runtime, setRuntime, messages, selectedModel, availableProviders } = useWorkspace();
  const liveAssist = useLiveAssistContextOptional();
  const { cloudOnline } = useCloudStatus();
  const [showConfirm, setShowConfirm] = useState(false);

  // Screen viewing in the typed lane needs a vision model. Vision uses the
  // backend's per-model caps for dynamic providers (local, opencode, Copilot)
  // when present, else the static capability map (not assumed true).
  // opencode Free renders as its own menu group but is the raw `opencode` provider.
  const rawProviderId = selectedModel?.providerId === 'opencode-free' ? 'opencode' : selectedModel?.providerId;
  const activeProvider = availableProviders?.find((p) => p.id === rawProviderId);
  const detectedCaps = activeProvider?.modelCapabilities?.[selectedModel?.modelName ?? ''];
  const modelHasVision = modelSupportsVision(selectedModel?.modelName ?? '', detectedCaps);

  // Runtime (local/cloud) is selectable only while the chat is empty; once the
  // session has messages it's pinned to its origin — switching needs a new chat.
  const isSessionEmpty = (messages?.length ?? 0) === 0;
  const handleRuntimeSelect = (r: 'local' | 'cloud') => {
    if (!isSessionEmpty) return; // locked for this session
    setRuntime(r);
  };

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
    onDialogChange?.(true);
  };

  const handleConfirmDesktop = () => {
    setShowConfirm(false);
    onDialogChange?.(false);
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
        {/* New Chat */}
        <button onClick={handleNewChat} className={iconBtnClass} title="New chat">
          <img src={NewChatWhite} alt="New chat" className="w-4 h-4" />
        </button>

        {/* Tab Toggle — hides/shows the one merged thread view. Visible
            whenever there's something to toggle. */}
        {hasMessages && (
          <button
            onClick={onToggleResponseBox}
            className={iconBtnClass}
            title="Toggle response"
          >
            <img
              src={TabIcon}
              alt="Toggle"
              className="w-4 h-4"
              style={showResponseBox
                ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
                : undefined
              }
            />
          </button>
        )}

        {/* Desktop Switch — leaving the overlay shuts voice down on the way out. */}
        <button
          onClick={handleDesktopClick}
          disabled={isAgentWorking}
          className={`${iconBtnClass} ${isAgentWorking ? 'opacity-30 cursor-not-allowed hover:bg-transparent' : ''}`}
          title={isAgentWorking ? 'Wait for the agent to finish before switching modes' : 'Desktop mode'}
        >
          <img src={DesktopWhite} alt="Desktop" className="w-4 h-4" />
        </button>

        {/* Search — opens session list in correct mode */}
        <button
          onClick={handleSearchClick}
          className={iconBtnClass}
          title={liveActive ? 'Search live sessions' : 'Search conversations'}
        >
          <img src={SearchWhite} alt="Search" className="w-4 h-4" />
        </button>

        {/* Appearance — toggles the bottom-centered blur slider popover.
            Available in both normal and live modes since it's a UI-level
            setting, not a workflow action. */}
        <button
          onClick={() => window.dispatchEvent(new CustomEvent('crux-toggle-overlay-appearance'))}
          className={iconBtnClass}
          title="Appearance"
        >
          <img src={AppearanceWhite} alt="Appearance" className="w-4 h-4" />
        </button>

        {/* Screen on/off — one eye for both lanes. While voice is on it
            pauses/resumes the live 1fps capture loop; otherwise it drives the
            typed lane's screen viewing (which needs a vision model). */}
        {(() => {
          const typedLaneBlocked = !liveActive && !modelHasVision && !isScreenViewing;
          return (
            <button
              onClick={onToggleScreenViewing}
              disabled={typedLaneBlocked}
              className={iconBtnClass}
              title={
                liveActive
                  ? (isScreenViewing ? 'Stop watching the screen' : 'Resume watching the screen')
                  : !modelHasVision
                    ? (isScreenViewing
                        ? 'Selected model has no vision - switch to a vision model or stop screen viewing'
                        : "Selected model has no vision - switch to a vision model to use screen viewing")
                    : isScreenViewing ? 'Stop screen viewing' : 'Start screen viewing'
              }
              style={typedLaneBlocked ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
            >
              <img
                src={OpenEyeWhite}
                alt="Screen viewing"
                className="w-4 h-4"
                style={isScreenViewing && (liveActive || modelHasVision)
                  ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
                  : undefined
                }
              />
            </button>
          );
        })()}

        {/* Cursor lock — live-assist only. Forces the OS default cursor
            across the whole overlay so screen-shared viewers don't see
            grab / pointer / I-beam shape changes revealing overlay
            interactions. Blue filter when active. */}
        {liveActive && liveAssist && (
          <button
            onClick={() => liveAssist.toggleCursorLock()}
            className={iconBtnClass}
            title={liveAssist.isCursorLocked
              ? 'Unlock cursor'
              : 'Lock cursor (screen-share safe)'}
          >
            <img
              src={CursorIcon}
              alt="Cursor lock"
              className="w-4 h-4"
              style={liveAssist.isCursorLocked
                ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
                : undefined}
            />
          </button>
        )}

        {/* Voice responses — toggles hearing replies aloud (Deepgram Aura TTS,
            same key as transcription) vs reading only. A persisted preference,
            so it's settable before the mic is ever turned on. Blue filter when
            voice is on. */}
        {liveAssist && (
          <button
            onClick={() => liveAssist.toggleTts()}
            className={iconBtnClass}
            title={liveAssist.ttsEnabled ? 'Voice responses on - click to read only' : 'Hear responses aloud'}
          >
            <img
              src={SpeakerIcon}
              alt="Voice responses"
              className="w-4 h-4"
              style={liveAssist.ttsEnabled ? { filter: BLUE_FILTER } : undefined}
            />
          </button>
        )}

        {/* Eraser — live-assist only. Wipes whatever the assistant has drawn
            on the screen (annotations auto-expire on screen change / new ask,
            this is the manual override). */}
        {liveActive && liveAssist && (
          <button
            onClick={() => liveAssist.clearAnnotations()}
            className={iconBtnClass}
            title="Erase on-screen drawings"
          >
            <img src={EraseIcon} alt="Erase drawings" className="w-4 h-4" />
          </button>
        )}

        {/* Persona editor — always available: with a voice session it edits
            that session's persona; without one it edits the user-level default
            applied to the next session. Blue filter signals an active persona. */}
        {liveAssist && (
          <button
            onClick={() => {
              if (liveAssist.isEditingPersona) liveAssist.cancelEditingPersona();
              else liveAssist.startEditingPersona();
            }}
            className={iconBtnClass}
            title={liveAssist.currentPersona
              ? 'Edit persona (active)'
              : 'Set persona'}
          >
            <img
              src={PersonaIcon}
              alt="Persona"
              className="w-4 h-4"
              style={(liveAssist.currentPersona || liveAssist.isEditingPersona)
                ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' }
                : undefined}
            />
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

        {/* Local / Cloud runtime. Local is always shown (default); Cloud
            appears only when a Crux Cloud is online. Blue marks the active
            runtime; locked once the session has messages. */}
        <button
          onClick={() => handleRuntimeSelect('local')}
          className={`${iconBtnClass} ${!isSessionEmpty ? 'cursor-not-allowed hover:bg-transparent' : ''}`}
          title={!isSessionEmpty
            ? `Running on ${runtime === 'cloud' ? 'Cloud' : 'Local'}, start a new chat to switch`
            : 'Run on this device (Local)'}
        >
          <img
            src={LocalWhite}
            alt="Local"
            className="w-4 h-4"
            style={runtime === 'local' ? { filter: BLUE_FILTER } : { opacity: 0.5 }}
          />
        </button>

        {cloudOnline && (
          <button
            onClick={() => handleRuntimeSelect('cloud')}
            className={`${iconBtnClass} ${!isSessionEmpty ? 'cursor-not-allowed hover:bg-transparent' : ''}`}
            title={!isSessionEmpty
              ? `Running on ${runtime === 'cloud' ? 'Cloud' : 'Local'}, start a new chat to switch`
              : 'Run on your Crux Cloud'}
          >
            <img
              src={CloudWhite}
              alt="Cloud"
              className="w-4 h-4"
              style={runtime === 'cloud' ? { filter: BLUE_FILTER } : { opacity: 0.5 }}
            />
          </button>
        )}

        {/* Build / Plan modes for the typed agent lane */}
        <button
          onClick={() => setWorkspaceMode('build')}
          className={iconBtnClass}
          title="Build mode"
        >
          <img
            src={BuildIcon}
            alt="Build"
            className="w-4 h-4"
            style={workspaceMode === 'build' ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' } : { opacity: 0.5 }}
          />
        </button>

        <button
          onClick={() => setWorkspaceMode('plan')}
          className={iconBtnClass}
          title="Plan mode"
        >
          <img
            src={PlanIcon}
            alt="Plan"
            className="w-4 h-4"
            style={workspaceMode === 'plan' ? { filter: 'brightness(0) saturate(100%) invert(55%) sepia(65%) saturate(500%) hue-rotate(180deg)' } : { opacity: 0.5 }}
          />
        </button>
      </div>

      <OverlayConfirmDialog
        isOpen={showConfirm}
        onConfirm={handleConfirmDesktop}
        onCancel={() => { setShowConfirm(false); onDialogChange?.(false); }}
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
