import { useState, useCallback, useEffect, useRef, memo} from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import { useCowork } from '../../context/CoworkContext';
import { useOverlayShortcut } from '../../hooks/useOverlayShortcut';
import { useLiveAssistHotkey } from '../../hooks/useLiveAssistHotkey';
import OverlayInputBox from './OverlayInputBox';
import OverlayResponseBox from './OverlayResponseBox';
import OverlayLiveHintBubble from './OverlayLiveHintBubble';
import OverlayTypingPill from './OverlayTypingPill';

/**
 * Root component for the transparent overlay window. Renders a draggable input
 * pill and response box over the user's desktop. Manages Electron mouse
 * forwarding via a MutationObserver so only interactive elements capture clicks
 * while the rest of the window remains click-through.
 */
const OverlayRoot = () => {
  const { setOverlayMode } = useEnvironment();
  const { sessionId, messages } = useCowork();
  const [showResponseBox, setShowResponseBox] = useState(false);
  const prevMsgCountRef = useRef(messages.length);

  // Auto-open response box when new messages arrive (not on initial load with existing messages)
  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      setShowResponseBox(true);
    }
    prevMsgCountRef.current = messages.length;
  }, [messages.length]);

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

  // Ctrl+Shift+Space (Cmd+Shift+Space on macOS) to close overlay
  useOverlayShortcut(handleSwitchToDesktop);

  // Ctrl/Cmd + \ to fire a manual Live Assist hint while live mode is active.
  useLiveAssistHotkey();

  const handleToggleResponseBox = useCallback(() => setShowResponseBox(prev => !prev), []);

  return (
    <div id="overlay-root" className="fixed inset-0 z-9999 pointer-events-none font-family-satoshi" style={{ background: 'transparent' }}>
      {/* Input box + settings bar (attached together) */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayInputBox
          showResponseBox={showResponseBox}
          onToggleResponseBox={handleToggleResponseBox}
          onSwitchToDesktop={handleSwitchToDesktop}
        />
      </div>

      {/* Response box */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayResponseBox isVisible={showResponseBox} />
      </div>

      {/* Live Assist transcript/hint bubble (only renders when live mode is active) */}
      <OverlayLiveHintBubble />

      {/* Text-only typing pill (Cmd/Ctrl+K or keyboard icon in the bubble header).
          Self-gates on liveActive + open state. */}
      <OverlayTypingPill />
    </div>
  );
};

export default memo(OverlayRoot);
