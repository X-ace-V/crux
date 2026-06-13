import { useRef, useEffect, useState, useCallback, memo, type CSSProperties } from 'react';
import type React from 'react';
import { useDraggable } from '../../hooks/useDraggable';
import { useCowork } from '../../context/CoworkContext';
import OverlayMessageBubble from './OverlayMessageBubble';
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

const OverlayResponseBox = ({ isVisible, windowed = false }: OverlayResponseBoxProps) => {
  const { messages, selectedModel } = useCowork();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  // Windowed mode keeps the pill and the chat box in one content-sized OS
  // window, so the pill's drag (useOverlayWindowDrag) moves the whole window —
  // chat box included. To place the chat box independently of the pill WITHOUT
  // spawning a second window, it carries its own in-window offset: dragging it
  // translates only itself, and OverlayRoot re-anchors the content-sized window
  // around it (moving the OS window so up/left drags work too). Unclamped —
  // OverlayRoot owns the re-anchoring.
  const [panelOffset, setPanelOffset] = useState({ x: 0, y: 0 });
  const panelDragOriginRef = useRef<{ pointerX: number; pointerY: number; offsetX: number; offsetY: number } | null>(null);

  const handlePanelDrag = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [data-no-drag]')) return;
    e.preventDefault();
    panelDragOriginRef.current = { pointerX: e.screenX, pointerY: e.screenY, offsetX: panelOffset.x, offsetY: panelOffset.y };

    const onMove = (ev: MouseEvent) => {
      const origin = panelDragOriginRef.current;
      if (!origin) return;
      // No clamp — OverlayRoot moves the window to follow up/left moves too.
      setPanelOffset({
        x: origin.offsetX + (ev.screenX - origin.pointerX),
        y: origin.offsetY + (ev.screenY - origin.pointerY),
      });
    };
    const onUp = () => {
      panelDragOriginRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [panelOffset.x, panelOffset.y]);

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

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // A transform-only move changes neither layout size nor DOM structure, so the
  // window's ResizeObserver/MutationObserver won't fire — nudge OverlayRoot to
  // re-fit the content-sized window to the box's new offset (else it clips).
  useEffect(() => {
    if (!windowed) return;
    window.dispatchEvent(new Event('overlay-content-resize'));
  }, [panelOffset.x, panelOffset.y, windowed]);

  if (!isVisible || messages.length === 0) return null;

  const width = isExpanded ? EXPANDED_WIDTH : COLLAPSED_WIDTH;
  // Collapsed uses soft maxHeight (content-fit, grows up to cap); expanded
  // locks to a fixed height so the box can't escape the viewport.
  const outerMaxHeight = isExpanded ? undefined : COLLAPSED_MAX_HEIGHT;
  const providerIcon = selectedModel ? PROVIDER_ICON[selectedModel.providerId] : null;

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
      ref={windowed ? undefined : elementRef}
      onMouseDown={windowed ? handlePanelDrag : onMouseDown}
      // Marked interactive so OverlayRoot's content-size pass measures this
      // box's POST-transform rect and grows the window to include its offset.
      data-overlay-interactive
      style={wrapperStyle}
      className="
        overlay-animate-in cursor-grab active:cursor-grabbing font-family-satoshi
        overlay-frost
        border border-white/15
        rounded-2xl
        flex flex-col overflow-hidden
      "
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {providerIcon && (
            <img
              src={providerIcon}
              alt=""
              className="w-3.5 h-3.5 shrink-0"
              title={selectedModel?.modelName}
            />
          )}
          <span className="text-xs text-white/50 tracking-wide truncate">
            {selectedModel?.modelName ?? 'Chat'}
          </span>
        </div>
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
      <div
        ref={scrollRef}
        className="overflow-y-auto px-3 py-2 custom-scrollbar"
        style={
          isExpanded
            ? { height: expandedInnerHeight }
            : { maxHeight: COLLAPSED_INNER_MAX_HEIGHT }
        }
      >
        {messages.map((msg, i) => (
          <OverlayMessageBubble key={i} message={msg} />
        ))}
      </div>
    </div>
  );
};

export default memo(OverlayResponseBox);
