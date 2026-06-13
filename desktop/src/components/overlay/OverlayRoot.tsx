import { useState, useCallback, useEffect, useMemo, useRef, memo } from 'react';
import type React from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import { useOverlayShortcut } from '../../hooks/useOverlayShortcut';
import { useLiveAssistHotkey } from '../../hooks/useLiveAssistHotkey';
import { endSessionApi } from '../../api/workspaceApi';
import OverlayInputBox from './OverlayInputBox';
import OverlayResponseBox from './OverlayResponseBox';
import OverlayLiveHintBubble from './OverlayLiveHintBubble';
import OverlayTypingPill from './OverlayTypingPill';
import OverlayAppearancePopover from './OverlayAppearancePopover';
import { useOverlayBlur } from '../../hooks/useOverlayBlur';

// Draggable boxes inside the content window. Module-scoped so it's a stable
// reference (not a hook dependency).
const DRAG_IDS = ['pill', 'chat', 'live'] as const;
type DragId = (typeof DRAG_IDS)[number];
type DragOffset = { x: number; y: number };

/**
 * Root component for the transparent overlay window. Renders a draggable input
 * pill and response box over the user's desktop. Manages Electron mouse
 * forwarding via a MutationObserver so only interactive elements capture clicks
 * while the rest of the window remains click-through.
 */
const OverlayRoot = () => {
  const { setOverlayMode } = useEnvironment();
  const { sessionId, messages, isAgentWorking } = useWorkspace();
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
  //   2. Frontend UI reset (on LA exit only). workspace-new-chat dispatches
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
      window.dispatchEvent(new CustomEvent('workspace-new-chat'));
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

  // ── Box drag (modal-grade movement) ──
  // The search modal feels great because it drags inside a full-screen window:
  // pure CSS, zero per-frame window IPC. We replicate that for the pill/chat/
  // live boxes WITHOUT keeping the window full-screen at rest (that blanked):
  //   grab  → expand the window to full work-area (one move+resize)
  //   drag  → move the box via direct DOM writes (no React re-render, no IPC)
  //   release → rebase offsets + shrink the window tight around the boxes
  // Offsets live here (not per-box) so the grab/release passes can shift every
  // box together. draggingBoxRef tells report() to leave the window full-size
  // mid-drag instead of fighting it.
  const dragElRefs = useRef<Record<DragId, HTMLElement | null>>({ pill: null, chat: null, live: null });
  const [boxOffsets, setBoxOffsets] = useState<Record<DragId, DragOffset>>({
    pill: { x: 0, y: 0 }, chat: { x: 0, y: 0 }, live: { x: 0, y: 0 },
  });
  // Source of truth during a drag/expand (mutated without re-rendering). Kept
  // in sync wherever setBoxOffsets is called, so it never needs a render write.
  const boxOffsetsRef = useRef(boxOffsets);
  const draggingBoxRef = useRef(false);
  // True while the window is held at full work-area size — during a box drag OR
  // while a full-screen modal/dialog (search, confirm) is open. Both expand the
  // same way and keep every box visually put, so opening search/chat no longer
  // yanks the input box to the corner the way the re-centering sheet did.
  const expandedRef = useRef(false);

  const applyTransform = useCallback((id: DragId, o: DragOffset) => {
    const el = dragElRefs.current[id];
    if (el) el.style.transform = (o.x || o.y) ? `translate(${o.x}px, ${o.y}px)` : '';
  }, []);

  const commitOffsets = useCallback((next: Record<DragId, DragOffset>) => {
    boxOffsetsRef.current = next;
    setBoxOffsets(next);
  }, []);

  // Expand the OS window to the full work-area and shift every box by the
  // window's move so each stays exactly where it was on screen (no jump). Shared
  // by box drags (need room to move freely) and modal opens (need the screen).
  const expandWindow = useCallback(() => {
    if (expandedRef.current) return;
    if (!window.electronAPI?.moveOverlayBy || !window.electronAPI?.resizeOverlayToContent) return;
    expandedRef.current = true;
    const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
    const toCornerX = (screen.availLeft ?? 0) - window.screenX;
    const toCornerY = (screen.availTop ?? 0) - window.screenY;
    window.electronAPI.moveOverlayBy(toCornerX, toCornerY);
    window.electronAPI.resizeOverlayToContent(
      window.screen.availWidth || window.innerWidth,
      window.screen.availHeight || window.innerHeight,
    );
    const cur = boxOffsetsRef.current;
    const shifted = Object.fromEntries(
      DRAG_IDS.map(d => [d, { x: cur[d].x - toCornerX, y: cur[d].y - toCornerY }]),
    ) as Record<DragId, DragOffset>;
    DRAG_IDS.forEach(d => applyTransform(d, shifted[d]));
    commitOffsets(shifted);
  }, [applyTransform, commitOffsets]);

  // Shrink the window back tight around the boxes: rebase offsets so content's
  // top-left sits at PAD, move the window to keep it visually put, then resize.
  const shrinkWindow = useCallback(() => {
    if (!expandedRef.current) return;
    expandedRef.current = false;
    const el = clusterRef.current;
    if (!el) { commitOffsets({ ...boxOffsetsRef.current }); return; }
    const PAD = 8;
    let minLeft = Infinity, minTop = Infinity, maxRight = -Infinity, maxBottom = -Infinity;
    el.querySelectorAll('[data-overlay-interactive], [data-overlay-menu]').forEach((node) => {
      const r = (node as HTMLElement).getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      minLeft = Math.min(minLeft, r.left);
      minTop = Math.min(minTop, r.top);
      maxRight = Math.max(maxRight, r.right);
      maxBottom = Math.max(maxBottom, r.bottom);
    });
    if (!Number.isFinite(minLeft)) { commitOffsets({ ...boxOffsetsRef.current }); return; }
    const rebaseX = Math.round(minLeft) - PAD;
    const rebaseY = Math.round(minTop) - PAD;
    const cur = boxOffsetsRef.current;
    const rebased = Object.fromEntries(
      DRAG_IDS.map(d => [d, { x: cur[d].x - rebaseX, y: cur[d].y - rebaseY }]),
    ) as Record<DragId, DragOffset>;
    DRAG_IDS.forEach(d => applyTransform(d, rebased[d]));
    window.electronAPI?.moveOverlayBy?.(rebaseX, rebaseY);
    window.electronAPI?.resizeOverlayToContent?.(
      Math.ceil(maxRight - minLeft) + 2 * PAD,
      Math.ceil(maxBottom - minTop) + 2 * PAD,
    );
    commitOffsets(rebased);
  }, [applyTransform, commitOffsets]);

  const startBoxDrag = useCallback((id: DragId) => (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [data-no-drag]')) return;
    if (!window.electronAPI?.moveOverlayBy || !window.electronAPI?.resizeOverlayToContent) return;
    e.preventDefault();
    draggingBoxRef.current = true;
    expandWindow();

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
      draggingBoxRef.current = false;
      // Stay expanded if a modal is still open; otherwise shrink tight.
      if (!document.querySelector('[data-overlay-fullscreen]')) shrinkWindow();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [applyTransform, expandWindow, shrinkWindow]);

  const dragApi = useMemo(() => ({
    pill: { ref: (el: HTMLElement | null) => { dragElRefs.current.pill = el; }, onStart: startBoxDrag('pill') },
    chat: { ref: (el: HTMLElement | null) => { dragElRefs.current.chat = el; }, onStart: startBoxDrag('chat') },
    live: { ref: (el: HTMLElement | null) => { dragElRefs.current.live = el; }, onStart: startBoxDrag('live') },
  }), [startBoxDrag]);
  useEffect(() => {
    if (!windowed) return;
    const el = clusterRef.current;
    if (!el || !window.electronAPI?.resizeOverlayToContent) return;
    const report = () => {
      // Full-screen modals/dialogs (search, confirm) need the whole screen.
      // Expand the SAME way a box drag does — moving the window to the corner
      // and shifting boxes to compensate — so the input box stays put instead of
      // snapping to a corner/centre while the panel opens elsewhere.
      const fs = !!document.querySelector('[data-overlay-fullscreen]');
      if (fs) { expandWindow(); return; }

      // Mid box-drag the window is intentionally full work-area; the drag owns
      // sizing until its release pass runs.
      if (draggingBoxRef.current) return;

      // A modal just closed while we were expanded → shrink back tight, keeping
      // the boxes where they are.
      if (expandedRef.current) { shrinkWindow(); return; }

      // Content-sized window with a FIXED top-left: it only grows down/right to
      // fit the cluster. Box drags are pure CSS transforms (smooth, no per-frame
      // window moves) inside the full-screen window from expandWindow.
      const base = el.getBoundingClientRect();
      let maxRight = base.right;
      let maxBottom = base.bottom;
      const measure = (node: Element) => {
        const r = (node as HTMLElement).getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        maxRight = Math.max(maxRight, r.right);
        maxBottom = Math.max(maxBottom, r.bottom);
      };
      // Boxes (transformed by their drag offset) + out-of-flow menus, so an open
      // menu or a down/right-dragged box both grow the window to fit.
      el.querySelectorAll('[data-overlay-interactive], [data-overlay-menu]').forEach(measure);
      // Hover submenus (model list, TTS voices) portal to <body> — outside the
      // cluster — and open to the RIGHT of the menu. Measure them too or the
      // content-sized window clips them at its old right edge.
      document.querySelectorAll('[data-overlay-submenu]').forEach(measure);

      const w = Math.ceil(maxRight) + 8;
      const h = Math.ceil(maxBottom) + 8;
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
  }, [windowed, expandWindow, shrinkWindow]);

  if (windowed) {
    // The cluster is always content-sized (relative w-fit) at the window's
    // top-left. When a drag or a modal expands the window to full work-area, the
    // boxes are kept in place by their compensated offsets (expandWindow) — no
    // layout switch, so nothing re-centres or jumps.
    return (
      <div
        ref={clusterRef}
        id="overlay-root"
        className={`flex flex-col items-center gap-2 font-family-satoshi relative w-fit ${
          liveActive && isCursorLocked ? 'overlay-cursor-locked' : ''
        }`}
        style={{ background: 'transparent', padding: 8 }}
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
          />
        </div>
        {/* Chat answer — in the same content-sized window (no separate window,
            so no second app instance to overwhelm the backend). */}
        {!liveActive && (
          <div className="pointer-events-auto" data-overlay-interactive>
            <OverlayResponseBox
              isVisible={showResponseBox}
              windowed
              dragOffset={boxOffsets.chat}
              registerDragEl={dragApi.chat.ref}
              onBoxDragStart={dragApi.chat.onStart}
            />
          </div>
        )}
        <OverlayLiveHintBubble
          windowed
          dragOffset={boxOffsets.live}
          registerDragEl={dragApi.live.ref}
          onBoxDragStart={dragApi.live.onStart}
        />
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
