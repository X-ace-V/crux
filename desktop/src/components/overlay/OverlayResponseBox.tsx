// components/overlay/OverlayResponseBox.tsx
// The overlay's single conversation surface: typed-agent messages and voice
// (Live Assist) turns render as one arrival-ordered thread, so switching the
// mic on/off never swaps the user to a different box.

import { useRef, useEffect, useState, memo, type CSSProperties } from 'react';
import type React from 'react';
import { useDraggable } from '../../hooks/useDraggable';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useLiveAssistContextOptional } from '../../context/LiveAssistContext';
import { useMergedOverlayThread } from '../../hooks/useMergedOverlayThread';
import OverlayMessageBubble from './OverlayMessageBubble';
import CruxLogoLoader from '../chat/CruxLogoLoader';
import ContextMeter from '../chat/ContextMeter';
import expandIcon from '../../assets/expand-white.svg';
import shrinkIcon from '../../assets/shrink-white.svg';
import OpenAIWhite from '../../assets/openai-white.svg';
import Claude from '../../assets/claude.svg';
import Gemini from '../../assets/gemini.svg';
import GrokWhite from '../../assets/grok-white.svg';
import OpenRouterWhite from '../../assets/openrouter-white.svg';

interface OverlayResponseBoxProps {
  isVisible: boolean;
  /** Phase 2: render filling its own content-sized window (no fixed
   *  positioning; drag moves the OS window; height clamps to the screen). */
  windowed?: boolean;
  /** Windowed drag (owned by OverlayRoot): current CSS translate offset, a ref
   *  registrar for the draggable element, and the mousedown handler. */
  dragOffset?: { x: number; y: number };
  registerDragEl?: (el: HTMLElement | null) => void;
  onBoxDragStart?: (e: React.MouseEvent) => void;
}

const COLLAPSED_WIDTH = 520;
const COLLAPSED_MAX_HEIGHT = 400;
const COLLAPSED_INNER_MAX_HEIGHT = 350;
const EXPANDED_WIDTH = 700;
// Expanded inner is fixed at this target; actual height is clamped against
// the viewport at render time so the box never exceeds the screen.
const EXPANDED_INNER_TARGET_HEIGHT = 580;
// Vertical chrome reserved around the bubble (header + input pill above +
// margins) when clamping against window height.
const VIEWPORT_CHROME_RESERVE = 180;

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

const OverlayResponseBox = ({ isVisible, windowed = false, dragOffset, registerDragEl, onBoxDragStart }: OverlayResponseBoxProps) => {
  const { messages, selectedModel, isLoading } = useWorkspace();
  const liveAssist = useLiveAssistContextOptional();
  const liveMessages = liveAssist?.liveMessages ?? [];
  const liveActive = !!liveAssist?.isLive;
  const thread = useMergedOverlayThread(messages, liveMessages);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  // Windowed drag is owned by OverlayRoot (full-screen-during-drag for smooth,
  // modal-grade movement). This box just renders the offset OverlayRoot gives it
  // and forwards its element + mousedown up.
  const panelOffset = dragOffset ?? { x: 0, y: 0 };

  // Viewport-clamped expanded height — responds to window resize so opening
  // the box on a short laptop screen doesn't overflow past the bottom.
  // Floors at 240 so on a tiny window the box is at least usable. In windowed
  // mode the window IS the box, so clamp against the SCREEN height instead of
  // window.innerHeight (which would be circular).
  const computeExpandedInnerHeight = (): number => {
    if (typeof window === 'undefined') return EXPANDED_INNER_TARGET_HEIGHT;
    const basis = windowed ? (window.screen?.availHeight || window.innerHeight) : window.innerHeight;
    const available = basis - VIEWPORT_CHROME_RESERVE;
    return Math.max(240, Math.min(EXPANDED_INNER_TARGET_HEIGHT, available));
  };
  const [expandedInnerHeight, setExpandedInnerHeight] = useState<number>(computeExpandedInnerHeight);
  useEffect(() => {
    const onResize = () => setExpandedInnerHeight(computeExpandedInnerHeight());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const { position, onMouseDown, elementRef } = useDraggable({
    initialPosition: {
      x: Math.max(8, (window.screen.availWidth || window.innerWidth) / 2 - 260),
      y: 140,
    },
  });

  // Auto-scroll to bottom when new messages arrive (either lane, and as
  // voice tokens stream in).
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [thread, isLoading]);

  if (!isVisible || thread.length === 0) return null;

  const width = isExpanded ? EXPANDED_WIDTH : COLLAPSED_WIDTH;
  // Collapsed uses soft maxHeight (content-fit, grows up to cap); expanded
  // locks to a fixed height so the box can't escape the viewport.
  const outerMaxHeight = isExpanded ? undefined : COLLAPSED_MAX_HEIGHT;

  // Header identity follows the lane that is actually answering: the live
  // resolver's pick while voice is on, the workspace model otherwise.
  const liveResolved = liveActive ? liveAssist?.resolvedProvider ?? null : null;
  const headerProviderId = liveResolved?.providerId ?? selectedModel?.providerId;
  const headerModelName = liveResolved?.modelId ?? selectedModel?.modelName ?? 'Chat';
  const providerIcon = headerProviderId ? PROVIDER_ICON[headerProviderId] : null;

  const lastEntry = thread[thread.length - 1];
  const waitingOnTypedLane = isLoading && lastEntry.source === 'chat' && lastEntry.message.role === 'user';
  const waitingOnVoiceLane = liveActive && liveAssist?.state === 'thinking'
    && lastEntry.source === 'live' && lastEntry.message.role === 'user';

  // Windowed: in flow inside the shared window, but draggable to its own offset
  // so it can sit independently of the pill (drag translates only this box).
  // Legacy (full-screen sheet): fixed-positioned + CSS-draggable.
  const wrapperStyle: CSSProperties = windowed
    ? {
        position: 'relative',
        width,
        maxHeight: outerMaxHeight,
        transform: (panelOffset.x || panelOffset.y) ? `translate(${panelOffset.x}px, ${panelOffset.y}px)` : undefined,
      }
    : { position: 'fixed', left: position.x, top: position.y, zIndex: 9999, width, maxHeight: outerMaxHeight };

  return (
    <div
      ref={windowed ? registerDragEl : elementRef}
      onMouseDown={windowed ? onBoxDragStart : onMouseDown}
      // Marked interactive so OverlayRoot's content-size pass measures this
      // box's POST-transform rect and grows the window to include its offset.
      data-overlay-interactive
      style={wrapperStyle}
      className="
        overlay-fade-in-opacity font-family-satoshi
        overlay-frost
        border border-white/15
        rounded-2xl
        flex flex-col overflow-hidden
      "
    >
      {/* Grab cursor lives on the header only: with it on the whole box, the
          streaming re-renders + auto-scroll constantly swap the element under
          a motionless cursor and the pointer flickers hand/arrow nonstop. */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 shrink-0 cursor-grab active:cursor-grabbing">
        <div className="flex items-center gap-2 min-w-0">
          {providerIcon && (
            <img
              src={providerIcon}
              alt=""
              className="w-3.5 h-3.5 shrink-0"
              title={headerModelName}
            />
          )}
          <span className="text-xs text-white/50 tracking-wide truncate flex-1 min-w-0">
            {headerModelName}
          </span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {liveActive && (
            <span className="text-[10px] text-white/40 tabular-nums" title="Voice session cost">
              {formatUsd(liveAssist?.costUsd ?? 0)}
            </span>
          )}
          <ContextMeter variant="overlay" onMouseDown={(e) => e.stopPropagation()} />
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-label={isExpanded ? 'Collapse chat' : 'Expand chat'}
            title={isExpanded ? 'Collapse' : 'Expand'}
            className="w-4 h-4 flex items-center justify-center rounded cursor-pointer hover:bg-white/10 transition-colors"
          >
            <img
              src={isExpanded ? shrinkIcon : expandIcon}
              alt=""
              className="w-2.5 h-2.5 opacity-70 hover:opacity-100"
              draggable={false}
            />
          </button>
        </div>
      </div>
      <div
        ref={scrollRef}
        className="overflow-y-auto px-3 py-2 custom-scrollbar cursor-default"
        style={
          isExpanded
            ? { height: expandedInnerHeight }
            : { maxHeight: COLLAPSED_INNER_MAX_HEIGHT }
        }
      >
        {thread.map((entry) => (
          <OverlayMessageBubble key={entry.key} message={entry.message} />
        ))}
        {/* Top-level "waiting" loader — mirrors the desktop ChatStream so the
            crux mark appears the instant a message is sent, during the gap
            before the agent's first thinking/tool event lands. Once the agent
            bubble is appended the last message is no longer the user's, so this
            hands off cleanly to the streaming loaders of either lane. */}
        {(waitingOnTypedLane || waitingOnVoiceLane) && <CruxLogoLoader alwaysWhite />}
      </div>
    </div>
  );
};

export default memo(OverlayResponseBox);
