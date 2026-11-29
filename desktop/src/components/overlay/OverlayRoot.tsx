import { useState, useCallback, useEffect, useMemo, useRef, memo } from 'react';
import type React from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import { useOverlayShortcut } from '../../hooks/useOverlayShortcut';
import { useLiveAssistHotkey } from '../../hooks/useLiveAssistHotkey';
import OverlayInputBox from './OverlayInputBox';
import OverlayResponseBox from './OverlayResponseBox';
import OverlayLiveBanners from './OverlayLiveBanners';
import OverlayAppearancePopover from './OverlayAppearancePopover';
import OverlayStatusBanner from './OverlayStatusBanner';
import { useOverlayBlur } from '../../hooks/useOverlayBlur';

// Draggable boxes inside the content window.
type DragId = 'pill' | 'chat';
type DragOffset = { x: number; y: number };

// Releasing the pill within this distance of its docked top-center spot snaps
// it home (offset cleared), which re-enables the Dynamic Island behavior.
const SNAP_BACK_RADIUS_PX = 48;

// ── Notch geometry ──
// The overlay window starts at display.bounds (y=0), so the menu-bar/notch row
// is inside the window: the docked cluster sits BELOW the menu bar, and the
// compact working island glides UP flush against the top edge, where its
// squared top corners make it read as an extension of the hardware notch.
// Docked cluster offset below the menu-bar row. 24px matches the old top-6
// offset the cluster had when the window started at workArea.y.
const CLUSTER_DOCK_MARGIN_PX = 24;

// Menu-bar strip height of the display the window was created on — main passes
// it via the overlay URL (see createOverlayWindow).
const parseMenuBarHeightParam = (): number => {
  const raw = Number(new URLSearchParams(window.location.search).get('menuBarHeight'));
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
};

/**
 * Root component for the transparent overlay window. Renders a draggable input
 * pill and response box over the user's desktop. Manages Electron mouse
 * forwarding via a MutationObserver so only interactive elements capture clicks
 * while the rest of the window remains click-through.
 */
const OverlayRoot = () => {
  const { setOverlayMode } = useEnvironment();
  const { sessionId, messages } = useWorkspace();
  const liveAssist = useLiveAssistContext();
  const { isLive: liveActive, isCursorLocked, liveMessages, currentSessionId: liveSessionId, stop: stopLiveAssist } = liveAssist;
  const [menuBarHeight] = useState(parseMenuBarHeightParam);
  // The answer surface is shown whenever the merged thread (typed session +
  // voice turns) has any messages — so opening the overlay on an EXISTING chat
  // shows the whole conversation immediately, and switching sessions reflects
  // the new one. A user collapse is remembered against the current
  // (sessions, message-counts) signature, so it auto-clears on a new message
  // or a session switch (no reset effects needed — purely derived).
  const [collapseSig, setCollapseSig] = useState<string | null>(null);
  const responseSig = `${sessionId ?? ''}:${messages.length}:${liveSessionId ?? ''}:${liveMessages.length}`;
  const showResponseBox = (messages.length > 0 || liveMessages.length > 0) && collapseSig !== responseSig;

  // Initialize the --overlay-blur CSS variable from persisted user setting
  // on overlay mount so every frost-glass surface paints with the right
  // blur on first render. The appearance popover mounts its own instance
  // of the hook to drive the slider.
  useOverlayBlur();

  // Report the overlay's live session to the main process so the global shortcut
  // carries it back to the desktop, and so in-overlay resumes (from the search
  // menu) update the shared slot. Null = new chat.
  useEffect(() => {
    window.electronAPI?.notifyCurrentSession?.(sessionId ?? null);
  }, [sessionId]);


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

  // Electron mouse forwarding — decided by hit-testing the cursor position, not
  // mouseenter/mouseleave pairs. Paired listeners get stuck: when a hovered
  // element is removed from the DOM (a closing menu, a dialog backdrop) its
  // mouseleave never fires, the window stays non-ignoring, and every click on
  // the "empty" desktop is swallowed. With forward:true the renderer keeps
  // receiving mousemove while ignoring, so re-deciding per move self-heals.
  useEffect(() => {
    if (!window.electronAPI?.setIgnoreMouseEvents) return;

    let isInteractive: boolean | null = null; // null = not yet applied
    let lastClientX = -1;
    let lastClientY = -1;
    let isMouseButtonDown = false; // flipping to ignore mid-drag would sever the drag

    const applyInteractive = (next: boolean) => {
      if (next === isInteractive) return;
      isInteractive = next;
      if (next) window.electronAPI?.setIgnoreMouseEvents?.(false);
      else window.electronAPI?.setIgnoreMouseEvents?.(true, { forward: true });
    };

    const cursorOverInteractive = () =>
      !!document.elementFromPoint(lastClientX, lastClientY)?.closest('[data-overlay-interactive]');

    const handleMouseMove = (event: MouseEvent) => {
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      if (isMouseButtonDown) return;
      applyInteractive(cursorOverInteractive());
    };
    const handleMouseDown = () => { isMouseButtonDown = true; };
    const handleMouseUp = () => {
      isMouseButtonDown = false;
      applyInteractive(cursorOverInteractive());
    };
    window.addEventListener('mousemove', handleMouseMove, true);
    window.addEventListener('mousedown', handleMouseDown, true);
    window.addEventListener('mouseup', handleMouseUp, true);

    // An interactive element vanishing under a motionless cursor (menu closed
    // by click or Escape) produces no mousemove to correct the state — re-run
    // the hit test whenever the DOM changes.
    const observer = new MutationObserver(() => {
      if (lastClientX < 0 || isMouseButtonDown) return;
      applyInteractive(cursorOverInteractive());
    });
    observer.observe(document.body, { childList: true, subtree: true });

    applyInteractive(false); // start click-through, matching the window's native default

    return () => {
      observer.disconnect();
      window.removeEventListener('mousemove', handleMouseMove, true);
      window.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('mouseup', handleMouseUp, true);
      window.electronAPI?.setIgnoreMouseEvents?.(false);
    };
  }, []);

  // Voice is a capability of the one overlay surface, not a mode — switching
  // to the desktop simply shuts the capture pipeline down on the way out.
  const handleSwitchToDesktop = useCallback(() => {
    if (liveActive) void stopLiveAssist();
    setOverlayMode(false, { sessionId });
  }, [liveActive, stopLiveAssist, setOverlayMode, sessionId]);

  // Ctrl+Shift+Space (Cmd+Shift+Space on macOS) to close overlay.
  useOverlayShortcut(handleSwitchToDesktop);

  // Ctrl/Cmd + \ to fire a manual Live Assist hint while live mode is active.
  useLiveAssistHotkey();

  const handleToggleResponseBox = useCallback(
    () => setCollapseSig(prev => (prev === responseSig ? null : responseSig)),
    [responseSig],
  );

  // The overlay is a fixed full work-area sheet (see main.js createOverlayWindow);
  // the cluster is laid out and dragged purely in CSS. `windowed` distinguishes
  // it from the legacy non-windowed fallback branch below; resizeOverlayToContent
  // is used only as a feature-detect for the modern overlay IPC surface.
  const windowed = typeof window !== 'undefined' && !!window.electronAPI?.resizeOverlayToContent;
  const clusterRef = useRef<HTMLDivElement>(null);

  // ── Box drag (modal-grade movement) ──
  // Each box (pill/chat/live) is moved by writing a CSS translate straight to its
  // element during the drag — no React re-render, no window IPC (the window never
  // moves) — then the final offset is committed to state on release so a later
  // re-render keeps the box where the user left it. Offsets live here (not
  // per-box) so a future pass could shift every box together.
  const dragElRefs = useRef<Record<DragId, HTMLElement | null>>({ pill: null, chat: null });
  const [boxOffsets, setBoxOffsets] = useState<Record<DragId, DragOffset>>({
    pill: { x: 0, y: 0 }, chat: { x: 0, y: 0 },
  });
  // Source of truth during a drag (mutated without re-rendering). Kept in sync
  // wherever setBoxOffsets is called, so it never needs a render write.
  const boxOffsetsRef = useRef(boxOffsets);

  const applyTransform = useCallback((id: DragId, o: DragOffset) => {
    const el = dragElRefs.current[id];
    if (el) el.style.transform = (o.x || o.y) ? `translate(${o.x}px, ${o.y}px)` : '';
  }, []);

  const commitOffsets = useCallback((next: Record<DragId, DragOffset>) => {
    boxOffsetsRef.current = next;
    setBoxOffsets(next);
  }, []);

  const startBoxDrag = useCallback((id: DragId) => (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [data-no-drag]')) return;
    if (!window.electronAPI?.resizeOverlayToContent) return;
    e.preventDefault();

    let lastX = e.screenX;
    let lastY = e.screenY;
    const onMove = (ev: MouseEvent) => {
      const dx = ev.screenX - lastX;
      const dy = ev.screenY - lastY;
      lastX = ev.screenX;
      lastY = ev.screenY;
      if (!dx && !dy) return;
      const next = { x: boxOffsetsRef.current[id].x + dx, y: boxOffsetsRef.current[id].y + dy };
      boxOffsetsRef.current = { ...boxOffsetsRef.current, [id]: next };
      applyTransform(id, next); // direct DOM only — no setState, no re-render, no IPC
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      // Pill only: releasing near the dock snaps it home so the island
      // behavior (keyed off a zero offset) turns back on.
      const releasedOffset = boxOffsetsRef.current[id];
      if (id === 'pill' && (releasedOffset.x || releasedOffset.y)
        && Math.hypot(releasedOffset.x, releasedOffset.y) <= SNAP_BACK_RADIUS_PX) {
        boxOffsetsRef.current = { ...boxOffsetsRef.current, pill: { x: 0, y: 0 } };
        applyTransform('pill', { x: 0, y: 0 });
      }
      // Persist the dragged position into state so a later re-render keeps it.
      commitOffsets({ ...boxOffsetsRef.current });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [applyTransform, commitOffsets]);

  const dragApi = useMemo(() => ({
    pill: { ref: (el: HTMLElement | null) => { dragElRefs.current.pill = el; }, onStart: startBoxDrag('pill') },
    chat: { ref: (el: HTMLElement | null) => { dragElRefs.current.chat = el; }, onStart: startBoxDrag('chat') },
  }), [startBoxDrag]);
  if (windowed) {
    // The window is a fixed full work-area transparent sheet (see main.js), so
    // the whole layout lives in CSS. The outer sheet is click-through
    // (pointer-events-none); only the interactive boxes opt back in. The cluster
    // is absolutely centred near the top and the boxes move via pure CSS drag
    // transforms — nothing resizes the OS window, so there is no geometry
    // desync to flicker or left-shift on open / app-switch.
    const clusterTop = menuBarHeight + CLUSTER_DOCK_MARGIN_PX;
    // How far the compact island travels up from the docked pill to sit flush
    // against the notch (top: 0). The cluster has 8px inner padding above the
    // pill.
    const compactNotchRise = clusterTop + 8;

    return (
      <div
        className={`fixed inset-0 pointer-events-none font-family-satoshi ${
          liveActive && isCursorLocked ? 'overlay-cursor-locked' : ''
        }`}
        style={{ background: 'transparent' }}
      >
        <div
          ref={clusterRef}
          id="overlay-root"
          className="absolute left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 w-fit"
          style={{ background: 'transparent', padding: 8, top: clusterTop }}
        >
          <div className="pointer-events-auto" data-overlay-interactive>
            <OverlayInputBox
              windowed
              showResponseBox={showResponseBox}
              onToggleResponseBox={handleToggleResponseBox}
              onSwitchToDesktop={handleSwitchToDesktop}
              dragOffset={boxOffsets.pill}
              registerDragEl={dragApi.pill.ref}
              onBoxDragStart={dragApi.pill.onStart}
              compactRisePx={compactNotchRise}
            />
          </div>
          {/* Single shared status banner — workspace errors/warnings/status land
              here, the same spot as the Live Assist marking line. */}
          <OverlayStatusBanner />
          {/* Voice-pipeline banners (retry/marking/errors) — transient signals
              only; the conversation renders in the merged response box. */}
          <OverlayLiveBanners />
          {/* One conversation surface for both lanes — in the same window (no
              separate window, so no second app instance to overwhelm the
              backend). */}
          <div className="pointer-events-auto" data-overlay-interactive>
            <OverlayResponseBox
              isVisible={showResponseBox}
              windowed
              dragOffset={boxOffsets.chat}
              registerDragEl={dragApi.chat.ref}
              onBoxDragStart={dragApi.chat.onStart}
            />
          </div>
        </div>
        {/* Rendered OUTSIDE the cluster: the cluster's -translate-x-1/2 transform
            is a containing block for position:fixed, so a popover nested in
            it would anchor to the cluster, not the screen. As a sibling of the
            cluster (no `windowed` prop) it uses its own default
            `fixed left-1/2 bottom-6` and sits at the bottom of the screen. */}
        <OverlayAppearancePopover />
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

      {/* Single shared status banner — workspace errors/warnings/status land
          here, the same spot as the Live Assist marking line. */}
      <OverlayStatusBanner />

      {/* Voice-pipeline banners (retry/marking/errors) — transient signals only. */}
      <OverlayLiveBanners />

      {/* One conversation surface for both lanes (legacy full-screen path). */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayResponseBox isVisible={showResponseBox} />
      </div>

      {/* Appearance slider popover — opens from the appearance icon in the
          settings bar. Self-gates on its own open state. */}
      <OverlayAppearancePopover />
    </div>
  );
};

export default memo(OverlayRoot);
