import { useState, useCallback, useEffect, useRef, memo} from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import { useCowork } from '../../context/CoworkContext';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import { useOverlayShortcut } from '../../hooks/useOverlayShortcut';
import { useLiveAssistHotkey } from '../../hooks/useLiveAssistHotkey';
import { endSessionApi } from '../../api/coworkApi';
import OverlayInputBox from './OverlayInputBox';
import OverlayResponseBox from './OverlayResponseBox';
import OverlayLiveHintBubble from './OverlayLiveHintBubble';
import OverlayTypingPill from './OverlayTypingPill';
import OverlayAppearancePopover from './OverlayAppearancePopover';
import { useOverlayBlur } from '../../hooks/useOverlayBlur';

/**
 * Root component for the transparent overlay window. Renders a draggable input
 * pill and response box over the user's desktop. Manages Electron mouse
 * forwarding via a MutationObserver so only interactive elements capture clicks
 * while the rest of the window remains click-through.
 */
const OverlayRoot = () => {
  const { setOverlayMode } = useEnvironment();
  const { sessionId, messages, isAgentWorking } = useCowork();
  const liveAssist = useLiveAssistContext();
  const { isLive: liveActive, isCursorLocked, stop: stopLiveAssist } = liveAssist;
  const [showResponseBox, setShowResponseBox] = useState(false);
  const prevMsgCountRef = useRef(messages.length);

  // Initialize the --overlay-blur CSS variable from persisted user setting
  // on overlay mount so every frost-glass surface paints with the right
  // blur on first render. The appearance popover mounts its own instance
  // of the hook to drive the slider.
  useOverlayBlur();

  // Auto-open response box when new messages arrive — suppressed while Live
  // Assist is on so the response box stays hidden and only one mode's chat
  // is ever visible at a time.
  useEffect(() => {
    if (liveActive) {
      prevMsgCountRef.current = messages.length;
      return;
    }
    if (messages.length > prevMsgCountRef.current) {
      setShowResponseBox(true);
    }
    prevMsgCountRef.current = messages.length;
  }, [messages.length, liveActive]);

  // Mode switch plumbing. Two things happen separately:
  //   1. Backend session termination (silent, mid-LA). When the user switches
  //      to Live Assist, we end the normal-agent session on the backend via
  //      endSessionApi. If a stream is mid-flight, we defer the call until
  //      the stream finishes (isAgentWorking true→false) so the response is
  //      written to history first. No UI changes during this — the user is
  //      in LA and the response box is already hidden.
  //   2. Frontend UI reset (on LA exit only). cowork-new-chat dispatches
  //      when the user leaves Live Assist, at which point local state
  //      (sessionId, messages) clears and the response box shows a fresh
  //      empty new-chat page. Previous conversations are still in the DB
  //      and resumable via the search icon.
  const prevLiveActiveRef = useRef(false);
  const prevIsWorkingRef = useRef(false);
  const pendingEndSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    const wasActive = prevLiveActiveRef.current;
    const wasWorking = prevIsWorkingRef.current;
    prevLiveActiveRef.current = liveActive;
    prevIsWorkingRef.current = isAgentWorking;

    // Live Assist just turned ON
    if (!wasActive && liveActive) {
      const idAtSwitch = sessionId;
      if (!idAtSwitch) return;
      if (isAgentWorking) {
        // Mid-flight: end after the stream completes so the response makes
        // it into the session's history.
        pendingEndSessionIdRef.current = idAtSwitch;
      } else {
        // Idle: end immediately — no reason to keep the session open.
        void endSessionApi(idAtSwitch);
      }
      return;
    }

    // Live Assist just turned OFF — reset the normal-chat UI to new chat.
    if (wasActive && !liveActive) {
      pendingEndSessionIdRef.current = null;
      window.dispatchEvent(new CustomEvent('cowork-new-chat'));
      setShowResponseBox(false);
      return;
    }

    // Still in LA: stream just finished (working → idle) — end the deferred
    // session now that the response is saved.
    if (liveActive && wasWorking && !isAgentWorking && pendingEndSessionIdRef.current) {
      const id = pendingEndSessionIdRef.current;
      pendingEndSessionIdRef.current = null;
      void endSessionApi(id);
    }
  }, [liveActive, isAgentWorking, sessionId]);

  // Make the document body transparent so the Electron window shows through
  useEffect(() => {
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
    const appRoot = document.getElementById('root');
    if (appRoot) {
      appRoot.style.background = 'transparent';
    }
    // No cleanup needed — overlay window is destroyed, not reused
  }, []);

  // Native hide paths (global shortcut, tray, desktop switch, soft-close) do
  // not unmount this React tree because the overlay window is kept warm.
  // Explicitly stop capture-heavy Live Assist before the full-screen native
  // overlay is hidden so audio/screen capture cannot keep running invisibly.
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlayDeactivate?.(() => {
      void stopLiveAssist();
      window.electronAPI?.stopScreenStream?.();
      setShowResponseBox(false);
    });
    return () => cleanup?.();
  }, [stopLiveAssist]);

  // Electron mouse forwarding — use a global approach with MutationObserver
  // to handle both static and dynamically added interactive elements (menus, dialogs)
  useEffect(() => {
    if (!window.electronAPI?.setIgnoreMouseEvents) return;

    const handleMouseEnter = () => {
      window.electronAPI?.setIgnoreMouseEvents?.(false);
    };
    const handleMouseLeave = () => {
      window.electronAPI?.setIgnoreMouseEvents?.(true, { forward: true });
    };

    const attachListeners = (el: Element) => {
      el.addEventListener('mouseenter', handleMouseEnter);
      el.addEventListener('mouseleave', handleMouseLeave);
    };
    const detachListeners = (el: Element) => {
      el.removeEventListener('mouseenter', handleMouseEnter);
      el.removeEventListener('mouseleave', handleMouseLeave);
    };

    // Attach to all current interactive elements
    const getAll = () => document.querySelectorAll('[data-overlay-interactive]');
    getAll().forEach(attachListeners);

    // Watch for new interactive elements (menus/dialogs appearing)
    const observer = new MutationObserver(() => {
      getAll().forEach((el) => {
        if (!(el as any).__overlayBound) {
          attachListeners(el);
          (el as any).__overlayBound = true;
        }
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      getAll().forEach(detachListeners);
      window.electronAPI?.setIgnoreMouseEvents?.(false);
    };
  }, []);

  const handleSwitchToDesktop = useCallback(() => {
    setOverlayMode(false, { sessionId });
  }, [setOverlayMode, sessionId]);

  // Ctrl+Shift+Space (Cmd+Shift+Space on macOS) to close overlay. Disabled
  // while Live Assist is on — matches the desktop icon being hidden in the
  // settings bar in LA mode. User must exit LA before switching windows.
  const handleShortcutSwitch = useCallback(() => {
    if (liveActive) return;
    handleSwitchToDesktop();
  }, [liveActive, handleSwitchToDesktop]);
  useOverlayShortcut(handleShortcutSwitch);

  // Ctrl/Cmd + \ to fire a manual Live Assist hint while live mode is active.
  useLiveAssistHotkey();

  const handleToggleResponseBox = useCallback(() => setShowResponseBox(prev => !prev), []);

  return (
    <div
      id="overlay-root"
      className={`fixed inset-0 z-9999 pointer-events-none font-family-satoshi ${
        liveActive && isCursorLocked ? 'overlay-cursor-locked' : ''
      }`}
      style={{ background: 'transparent' }}
    >
      {/* Input box + settings bar (attached together) */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayInputBox
          showResponseBox={showResponseBox}
          onToggleResponseBox={handleToggleResponseBox}
          onSwitchToDesktop={handleSwitchToDesktop}
        />
      </div>

      {/* Response box — hidden while Live Assist is on so only one mode's
          chat ever shows. cowork-new-chat fires on LA exit, so when this
          re-renders the normal-chat state is already fresh. */}
      {!liveActive && (
        <div className="pointer-events-auto" data-overlay-interactive>
          <OverlayResponseBox isVisible={showResponseBox} />
        </div>
      )}

      {/* Live Assist transcript/hint bubble (only renders when live mode is active) */}
      <OverlayLiveHintBubble />

      {/* Text-only typing pill (Cmd/Ctrl+K or keyboard icon in the bubble header).
          Self-gates on liveActive + open state. */}
      <OverlayTypingPill />

      {/* Appearance slider popover — opens from the appearance icon in the
          settings bar. Self-gates on its own open state. */}
      <OverlayAppearancePopover />
    </div>
  );
};

export default memo(OverlayRoot);
