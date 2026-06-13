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
  // The answer surface is shown whenever the active (non-live) session has any
  // messages — so opening the overlay on an EXISTING chat shows the whole
  // conversation immediately, and switching sessions reflects the new one. A
  // user collapse is remembered against the current (session, message-count)
  // signature, so it auto-clears on a new message or a session switch (no reset
  // effects needed — purely derived).
  const [collapseSig, setCollapseSig] = useState<string | null>(null);
  const responseSig = `${sessionId ?? ''}:${messages.length}`;
  const showResponseBox = !liveActive && messages.length > 0 && collapseSig !== responseSig;

  // Initialize the --overlay-blur CSS variable from persisted user setting
  // on overlay mount so every frost-glass surface paints with the right
  // blur on first render. The appearance popover mounts its own instance
  // of the hook to drive the slider.
  useOverlayBlur();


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
      setCollapseSig(null); // fresh chat: cleared messages already hide the box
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
      setCollapseSig(null); // reset override so the next open shows the chat again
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

  const handleToggleResponseBox = useCallback(
    () => setCollapseSig(prev => (prev === responseSig ? null : responseSig)),
    [responseSig],
  );

  // Phase 2 control window: render the pill/menus/live widgets as a content-
  // sized vertical cluster and report its size so main shrinks the OS window to
  // fit (never full-screen → can't black out the desktop). When the new IPC is
  // absent (stale main process), fall back to the legacy full-screen sheet.
  const windowed = typeof window !== 'undefined' && !!window.electronAPI?.resizeOverlayToContent;
  const clusterRef = useRef<HTMLDivElement>(null);
  // True while a full-screen modal (search/confirm) is open and the window is
  // expanded to full-screen. We then anchor the widget cluster at top-CENTER so
  // it stays where it was instead of snapping to the window's top-left corner.
  const [fullscreenMode, setFullscreenMode] = useState(false);
  // The window is content-sized (never a full-screen sheet — that caused
  // blank-screen renders). To let a box be dragged UP/LEFT — not just down/right
  // off a fixed corner — the window FOLLOWS the boxes: when content would extend
  // past the window's top-left, we move the OS window there and shift the whole
  // cluster by the same amount so nothing visually jumps. Box drags themselves
  // are plain CSS transforms inside the box components. Measurements are
  // viewport-relative (invariant under window moves), so this stays stable.
  const [clusterShift, setClusterShift] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!windowed) return;
    const el = clusterRef.current;
    if (!el || !window.electronAPI?.resizeOverlayToContent) return;
    const CONTENT_PAD = 8;
    const report = () => {
      // Full-screen modals (search, confirm) need the whole screen to center
      // correctly — expand the window instead of content-sizing it.
      const fs = !!document.querySelector('[data-overlay-fullscreen]');
      setFullscreenMode(fs);
      window.electronAPI?.setControlFullscreen?.(fs);
      if (fs) return;

      const base = el.getBoundingClientRect();
      let maxRight = base.right;
      let maxBottom = base.bottom;
      let minLeft = Infinity;
      let minTop = Infinity;
      const measure = (node: Element) => {
        const r = (node as HTMLElement).getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        maxRight = Math.max(maxRight, r.right);
        maxBottom = Math.max(maxBottom, r.bottom);
        minLeft = Math.min(minLeft, r.left);
        minTop = Math.min(minTop, r.top);
      };
      // Boxes (transformed by their drag offset) + out-of-flow menus, so an open
      // menu or an up/left-dragged box both grow/move the window to fit.
      el.querySelectorAll('[data-overlay-interactive], [data-overlay-menu]').forEach(measure);
      // Hover submenus (model list, TTS voices) portal to <body> — outside the
      // cluster — and open to the RIGHT of the menu. Measure them too or the
      // content-sized window clips them at its old right edge.
      document.querySelectorAll('[data-overlay-submenu]').forEach(measure);

      // Re-anchor: keep content's top-left at CONTENT_PAD inside the window by
      // moving the OS window to absorb any drift, and counter-shifting the
      // cluster so boxes don't visually move. This is what lets boxes travel
      // up/left while the window stays a small box that tracks them.
      const driftLeft = Number.isFinite(minLeft) ? Math.round(minLeft) - CONTENT_PAD : 0;
      const driftTop = Number.isFinite(minTop) ? Math.round(minTop) - CONTENT_PAD : 0;
      if (driftLeft !== 0 || driftTop !== 0) {
        window.electronAPI?.moveOverlayBy?.(driftLeft, driftTop);
        setClusterShift((s) => ({ x: s.x - driftLeft, y: s.y - driftTop }));
        // The shift changes the DOM transform (no observer fires) — re-measure
        // next frame so the size below reflects the re-anchored positions.
        schedule();
        return;
      }

      const w = Math.ceil(maxRight) + CONTENT_PAD;
      const h = Math.ceil(maxBottom) + CONTENT_PAD;
      if (w > 1 && h > 1) window.electronAPI?.resizeOverlayToContent?.(w, h);
    };
    // Coalesce bursts of mutations/resizes into one measurement per frame.
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; report(); });
    };
    report();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    // Observe the whole body: menus/dialogs mount without resizing the cluster,
    // and some (confirm dialog) portal OUTSIDE the cluster — we still need to
    // catch them to toggle full-screen / re-measure.
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true });
    // The response box is dragged via a CSS transform (no layout/DOM change),
    // so it nudges us explicitly to re-fit the window around its new offset.
    window.addEventListener('overlay-content-resize', schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('overlay-content-resize', schedule);
    };
  }, [windowed]);

  if (windowed) {
    // Fullscreen (modal open): root fills the screen and is click-through; the
    // cluster sits at top-center so it doesn't jump to the corner. Content-sized
    // (normal): the root IS the cluster and gets measured for the window size.
    return (
      <div
        ref={clusterRef}
        id="overlay-root"
        className={`flex flex-col items-center gap-2 font-family-satoshi ${
          fullscreenMode ? 'fixed inset-0 pt-6 pointer-events-none' : 'relative w-fit'
        } ${liveActive && isCursorLocked ? 'overlay-cursor-locked' : ''}`}
        style={{
          background: 'transparent',
          padding: fullscreenMode ? undefined : 8,
          // Counter-shift so the window can follow boxes up/left without them
          // visually jumping (see clusterShift above).
          transform: fullscreenMode ? undefined : `translate(${clusterShift.x}px, ${clusterShift.y}px)`,
        }}
      >
        <div className="pointer-events-auto" data-overlay-interactive>
          <OverlayInputBox
            windowed
            showResponseBox={showResponseBox}
            onToggleResponseBox={handleToggleResponseBox}
            onSwitchToDesktop={handleSwitchToDesktop}
          />
        </div>
        {/* Chat answer — in the same content-sized window (no separate window,
            so no second app instance to overwhelm the backend). */}
        {!liveActive && (
          <div className="pointer-events-auto" data-overlay-interactive>
            <OverlayResponseBox isVisible={showResponseBox} windowed />
          </div>
        )}
        <OverlayLiveHintBubble windowed />
        <OverlayTypingPill windowed />
        <OverlayAppearancePopover windowed />
      </div>
    );
  }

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

      {/* Response box — rendered locally (legacy full-screen path). Hidden while
          Live Assist is on so only one mode's chat ever shows. */}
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
