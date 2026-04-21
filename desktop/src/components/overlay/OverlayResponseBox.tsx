import { useRef, useEffect, useState, memo} from 'react';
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
}

const COLLAPSED_WIDTH = 520;
const COLLAPSED_MAX_HEIGHT = 400;
const COLLAPSED_INNER_MAX_HEIGHT = 350;
const EXPANDED_WIDTH = 700;
const EXPANDED_MAX_HEIGHT = 720;
const EXPANDED_INNER_MAX_HEIGHT = 670;

const PROVIDER_ICON: Record<string, string> = {
  openai: OpenAIWhite,
  anthropic: Claude,
  google: Gemini,
  xai: GrokWhite,
  openrouter: OpenRouterWhite,
};

const OverlayResponseBox = ({ isVisible }: OverlayResponseBoxProps) => {
  const { messages, selectedModel } = useCowork();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);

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

  if (!isVisible || messages.length === 0) return null;

  const width = isExpanded ? EXPANDED_WIDTH : COLLAPSED_WIDTH;
  const maxHeight = isExpanded ? EXPANDED_MAX_HEIGHT : COLLAPSED_MAX_HEIGHT;
  const innerMaxHeight = isExpanded ? EXPANDED_INNER_MAX_HEIGHT : COLLAPSED_INNER_MAX_HEIGHT;
  const providerIcon = selectedModel ? PROVIDER_ICON[selectedModel.providerId] : null;

  return (
    <div
      ref={elementRef}
      onMouseDown={onMouseDown}
      style={{
        position: 'fixed',
        left: position.x,
        top: position.y,
        zIndex: 9999,
        width,
        maxHeight,
      }}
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
          className="w-5 h-5 flex items-center justify-center rounded cursor-pointer hover:bg-white/10 transition-colors"
        >
          <img
            src={isExpanded ? shrinkIcon : expandIcon}
            alt=""
            className="w-3.5 h-3.5 opacity-70 hover:opacity-100"
            draggable={false}
          />
        </button>
      </div>
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-2 custom-scrollbar"
        style={{ maxHeight: innerMaxHeight }}
      >
        {messages.map((msg, i) => (
          <OverlayMessageBubble key={i} message={msg} />
        ))}
      </div>
    </div>
  );
};

export default memo(OverlayResponseBox);
