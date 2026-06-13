// components/overlay/OverlayLiveHintBubble.tsx
// Live-Assist response box. Same chat-style rendering as OverlayResponseBox
// (uses OverlayMessageBubble + MarkdownRenderer), so a turn looks like a
// normal back-and-forth: the spoken transcript appears as the user message,
// the LLM hint streams in as the agent message with full markdown support.
//
// Header is intentionally minimal in live mode — provider icon (hover
// shows the model id), a short shortcut hint, running cost, stop-on-hover.
// The bubble only appears once real messages land; live state itself is
// surfaced in the input pill.

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import { useDraggable } from '../../hooks/useDraggable';
import { PROVIDER_NAMES } from '../../lib/liveAssistProviders';
import { setPendingOverlaySettings } from '../../lib/pendingOverlaySettings';
import OverlayMessageBubble from './OverlayMessageBubble';
import CruxLogoLoader from '../chat/CruxLogoLoader';
import KeyboardIcon from '../../assets/keyboard.svg';
import OpenAIWhite from '../../assets/openai-white.svg';
import Claude from '../../assets/claude.svg';
import Gemini from '../../assets/gemini.svg';
import GrokWhite from '../../assets/grok-white.svg';
import OpenRouterWhite from '../../assets/openrouter-white.svg';
import PlusWhite from '../../assets/plus-white.svg';
import ExpandWhite from '../../assets/expand-white.svg';
import ShrinkWhite from '../../assets/shrink-white.svg';

const BOX_WIDTH = 560;
const EXPANDED_BOX_WIDTH = 700;
const COLLAPSED_INNER_MAX_HEIGHT = 420;
// Upper cap on the expanded chat area. Actual height is clamped against the
// viewport at render time so the bubble never exceeds the screen no matter
// how tall this target is.
const EXPANDED_INNER_TARGET_HEIGHT = 580;
// Vertical chrome we reserve around the bubble (header + pill above + margins)
// when clamping against viewport height.
const VIEWPORT_CHROME_RESERVE = 180;
const initialBoxPosition = (): { x: number; y: number } => {
  const x = typeof window !== 'undefined'
    ? Math.max(8, Math.round((window.innerWidth - BOX_WIDTH) / 2))
    : 100;
  return { x, y: 96 };
};

const PROVIDER_ICON: Record<string, string> = {
  openai: OpenAIWhite,
  anthropic: Claude,
  google: Gemini,
  xai: GrokWhite,
  openrouter: OpenRouterWhite,
};

const formatUsd = (usd: number): string => {
  if (usd === 0) return '$0.00';
  if (usd < 0.001) return '<$0.001';
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
};

const OverlayLiveHintBubble = ({ windowed = false }: { windowed?: boolean }) => {
  const {
    isLive,
    liveMessages,
    error,
    resolvedProvider,
    costUsd,
    bubbleHidden,
    retryStatus,
    isMarkingScreen,
    dismissError,
    stop,
  } = useLiveAssistContext();
  const [hover, setHover] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [retryDismissed, setRetryDismissed] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Reset the retry-banner dismissal once the dispatcher recovers, so a fresh
  // retry storm later in the session still surfaces.
  useEffect(() => {
    if (!retryStatus) setRetryDismissed(false);
  }, [retryStatus]);

  // Viewport-clamped expanded height — responds to window resize so opening
  // the bubble on a short laptop screen doesn't overflow past the bottom.
  // Floors at 240 so on a tiny window the bubble is at least usable.
  const computeExpandedHeight = (): number => {
    if (typeof window === 'undefined') return EXPANDED_INNER_TARGET_HEIGHT;
    // In windowed mode the window IS the bubble, so clamp against the SCREEN
    // height, not window.innerHeight (which would be circular).
    const basis = windowed ? (window.screen?.availHeight || window.innerHeight) : window.innerHeight;
    const available = basis - VIEWPORT_CHROME_RESERVE;
    return Math.max(240, Math.min(EXPANDED_INNER_TARGET_HEIGHT, available));
  };
  const [expandedHeight, setExpandedHeight] = useState<number>(computeExpandedHeight);
  useEffect(() => {
    const onResize = () => setExpandedHeight(computeExpandedHeight());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const { position, onMouseDown, elementRef } = useDraggable({
    initialPosition: initialBoxPosition(),
    padding: 8,
  });

  // Windowed mode shares one content-sized OS window with the input pill and
  // chat box. To let the live bubble be placed independently — WITHOUT moving
  // the whole window, which would drag the others along — it carries its own
  // in-window offset: dragging translates only the bubble, and OverlayRoot
  // re-anchors the content-sized window around it (moving the OS window so
  // up/left drags work too). Unclamped — OverlayRoot owns the re-anchoring.
  const [bubbleOffset, setBubbleOffset] = useState({ x: 0, y: 0 });
  const bubbleDragOriginRef = useRef<{ pointerX: number; pointerY: number; offsetX: number; offsetY: number } | null>(null);

  const handleBubbleDrag = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [data-no-drag]')) return;
    e.preventDefault();
    bubbleDragOriginRef.current = { pointerX: e.screenX, pointerY: e.screenY, offsetX: bubbleOffset.x, offsetY: bubbleOffset.y };

    const onMove = (ev: MouseEvent) => {
      const origin = bubbleDragOriginRef.current;
      if (!origin) return;
      // No clamp — OverlayRoot moves the window to follow up/left moves too.
      setBubbleOffset({
        x: origin.offsetX + (ev.screenX - origin.pointerX),
        y: origin.offsetY + (ev.screenY - origin.pointerY),
      });
    };
    const onUp = () => {
      bubbleDragOriginRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [bubbleOffset.x, bubbleOffset.y]);

  // Transform-only moves don't trigger the window's Resize/Mutation observers —
  // nudge OverlayRoot to re-fit the content-sized window to the bubble's offset.
  useEffect(() => {
    if (!windowed) return;
    window.dispatchEvent(new Event('overlay-content-resize'));
  }, [bubbleOffset.x, bubbleOffset.y, windowed]);

  // Auto-scroll to the newest message (and as tokens stream in).
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [liveMessages]);

  if (!isLive && !error && !retryStatus) return null;
  // User toggled the bubble off via the tab icon — keep listening, just hide
  // the panel. Errors and retry banners still surface so the user knows if
  // something broke.
  if (bubbleHidden && !error && !retryStatus) return null;
  // No messages yet → suppress the floating bubble entirely. Live state is
  // already visible in the input pill; a pre-conversation placeholder here
  // just adds noise.
  if (isLive && liveMessages.length === 0 && !error && !retryStatus) return null;

  const providerIcon = resolvedProvider ? PROVIDER_ICON[resolvedProvider.providerId] : null;
  const providerName = resolvedProvider ? PROVIDER_NAMES[resolvedProvider.providerId] : 'No provider';
  const providerDim = resolvedProvider ? resolvedProvider.source !== 'user-pref' : true;

  const handleErrorAction = () => {
    if (!error?.action) return;
    switch (error.action.kind) {
      case 'open-settings':
        // Hand off the target tab to the main window via localStorage, then
        // ask the main process to disable overlay mode — AppShell consumes
        // the flag on overlay-mode-changed and opens the Keys settings tab
        // where API keys (incl. Deepgram) are configured.
        setPendingOverlaySettings('keys');
        window.electronAPI?.setOverlayMode?.(false);
        dismissError();
        break;
      case 'retry':
      case 'dismiss':
      case 'open-system-permissions':
        dismissError();
        break;
    }
  };

  return (
    <div
      ref={windowed ? undefined : elementRef}
      data-overlay-interactive
      className={`pointer-events-auto z-10000 cursor-grab active:cursor-grabbing font-family-satoshi ${windowed ? 'relative' : 'fixed'}`}
      style={
        windowed
          ? {
              width: isExpanded ? EXPANDED_BOX_WIDTH : BOX_WIDTH,
              maxWidth: 'calc(100vw - 32px)',
              transform: (bubbleOffset.x || bubbleOffset.y) ? `translate(${bubbleOffset.x}px, ${bubbleOffset.y}px)` : undefined,
            }
          : {
              left: position.x,
              top: position.y,
              width: isExpanded ? EXPANDED_BOX_WIDTH : BOX_WIDTH,
              maxWidth: 'calc(100vw - 32px)',
            }
      }
      onMouseDown={windowed ? handleBubbleDrag : onMouseDown}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* Retry banner — surfaces while the dispatcher is mid-retry-loop so the
          user knows the silence isn't a hang. Replaced by a real error toast
          if all attempts exhaust, or vanishes silently when a token streams. */}
      {retryStatus && !error && !retryDismissed && (
        <div
          className="mb-2 flex items-center gap-2 px-3 py-2 text-sm font-family-satoshi font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150"
          style={{
            backgroundColor: 'rgba(120, 53, 15, 0.50)',
            border: '1px solid rgba(180, 83, 9, 0.60)',
            borderRadius: 10,
            color: '#fcd34d',
          }}
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
          <div className="flex-1 min-w-0 truncate">
            Reconnecting… (attempt {retryStatus.attempt}/{retryStatus.maxAttempts})
          </div>
          <button
            onClick={() => setRetryDismissed(true)}
            className="shrink-0 w-6 h-6 flex items-center justify-center rounded-md opacity-70 hover:opacity-100 hover:bg-white/10 transition-all cursor-pointer"
            title="Dismiss"
            aria-label="Dismiss"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* Marking indicator — fills the perceptual gap between the (fast)
          text answer and the on-screen marks landing: the assistant is
          "looking at" the screen to place them. Vanishes the moment the
          marks render. */}
      {isMarkingScreen && !error && (
        <div
          className="mb-2 flex items-center gap-2 px-3 py-2 text-sm font-family-satoshi font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150"
          style={{
            backgroundColor: 'rgba(30, 58, 138, 0.50)',
            border: '1px solid rgba(59, 130, 246, 0.55)',
            borderRadius: 10,
            color: '#93c5fd',
          }}
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse shrink-0" />
          <div className="flex-1 min-w-0 truncate">Marking your screen…</div>
        </div>
      )}

      {error && (() => {
        // Match the desktop ApiKeyToast/WorkspaceToast palette so users see
        // the same severity colors everywhere. One-line layout by default;
        // we only break to a second line when the body is genuinely useful
        // and the title alone wouldn't tell the user what to do.
        const palette = error.severity === 'error'
          ? { bg: 'rgba(127, 29, 29, 0.50)', border: 'rgba(185, 28, 28, 0.60)', text: '#fca5a5' }
          : error.severity === 'warning'
            ? { bg: 'rgba(120, 53, 15, 0.50)', border: 'rgba(180, 83, 9, 0.60)', text: '#fcd34d' }
            : { bg: 'rgba(30, 58, 138, 0.45)', border: 'rgba(59, 130, 246, 0.55)', text: '#bfdbfe' };
        // Compose the visible message into one line. Body collapses into the
        // title unless it's so important we let it wrap.
        const oneLiner = error.body && error.body.length + error.title.length < 110
          ? `${error.title}: ${error.body}`
          : error.title;
        const showBodyOnSecondLine = !!error.body && (error.body.length + error.title.length >= 110);
        return (
          <div
            className="mb-2 flex items-center gap-2 px-3 py-2 text-sm font-family-satoshi font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150"
            style={{
              backgroundColor: palette.bg,
              border: `1px solid ${palette.border}`,
              borderRadius: 10,
              color: palette.text,
            }}
          >
            <div className="flex-1 min-w-0">
              <div className="truncate">{oneLiner}</div>
              {showBodyOnSecondLine && (
                <div className="text-xs opacity-85 mt-0.5">{error.body}</div>
              )}
            </div>
            {error.action && (
              <button
                onClick={handleErrorAction}
                className="shrink-0 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 transition-colors text-white font-family-satoshi"
              >
                {error.action.label}
              </button>
            )}
            <button
              onClick={dismissError}
              className="shrink-0 w-6 h-6 flex items-center justify-center rounded-md opacity-70 hover:opacity-100 hover:bg-white/10 transition-all cursor-pointer"
              title="Dismiss"
              aria-label="Dismiss"
            >
              <img
                src={PlusWhite}
                alt=""
                className="w-3.5 h-3.5 rotate-45"
                style={{ filter: 'brightness(1.2)' }}
              />
            </button>
          </div>
        );
      })()}

      {isLive && liveMessages.length > 0 && (
        <div className="rounded-2xl overlay-frost border border-white/15 shadow-2xl overflow-hidden flex flex-col">
          {/* Header: provider icon (hover → model id) • shortcut hint • cost • stop */}
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {providerIcon && (
                <img
                  src={providerIcon}
                  alt={providerName}
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ opacity: providerDim ? 0.5 : 1 }}
                  title={resolvedProvider ? resolvedProvider.modelId : providerName}
                />
              )}
              <span className="text-xs text-white/50 tracking-wide shrink-0">
                Cmd/Ctrl+M to mute
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {/* Type-instead-of-speak trigger. Fires a window event that the
                  OverlayTypingPill listens for; the same event is dispatched
                  by the Cmd/Ctrl+K hotkey. Only shown in Live Assist — the
                  bubble itself only renders in live mode, so no extra gate. */}
              <button
                onClick={() => window.dispatchEvent(new CustomEvent('crux-toggle-live-type'))}
                className="w-5 h-5 flex items-center justify-center rounded cursor-pointer hover:bg-white/10 transition-colors"
                title="Type instead of speaking (Cmd/Ctrl+K)"
                aria-label="Open typing input"
              >
                <img src={KeyboardIcon} alt="" className="w-3.5 h-3.5 opacity-70" />
              </button>
              <span className="text-[10px] text-white/40 tabular-nums" title="Cost this session">
                {formatUsd(costUsd)}
              </span>
              {hover && (
                <button
                  onClick={stop}
                  className="text-xs text-white/60 hover:text-white px-2 py-0.5 rounded-md hover:bg-white/10"
                >
                  Stop
                </button>
              )}
              <button
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setIsExpanded((prev) => !prev)}
                className="w-4 h-4 flex items-center justify-center rounded cursor-pointer hover:bg-white/10 transition-colors"
                title={isExpanded ? 'Collapse' : 'Expand'}
                aria-label={isExpanded ? 'Collapse chat' : 'Expand chat'}
              >
                <img src={isExpanded ? ShrinkWhite : ExpandWhite} alt="" className="w-2.5 h-2.5 opacity-70" draggable={false} />
              </button>
            </div>
          </div>

          {/* Chat-style message list — uses the same OverlayMessageBubble as the
              normal agent chat so user messages appear right-aligned and agent
              responses get full markdown rendering.
              Expanded: locked to a fixed height so the bubble never escapes
              its frame no matter how long the conversation runs — content
              scrolls inside. Collapsed: content-fit up to the cap. */}
          <div
            ref={scrollRef}
            className="overflow-y-auto px-3 py-2 custom-scrollbar"
            style={
              isExpanded
                ? { height: expandedHeight }
                : { maxHeight: COLLAPSED_INNER_MAX_HEIGHT, minHeight: 80 }
            }
          >
            {liveMessages.map((msg) => (
              <OverlayMessageBubble key={msg.messageId} message={msg} compact={false} />
            ))}
            {liveMessages.length > 0 && liveMessages[liveMessages.length - 1].role === 'user' && (
              <CruxLogoLoader />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default memo(OverlayLiveHintBubble);
