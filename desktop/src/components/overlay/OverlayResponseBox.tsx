import { useRef, useEffect, memo} from 'react';
import { useDraggable } from '../../hooks/useDraggable';
import { useCowork } from '../../context/CoworkContext';
import OverlayMessageBubble from './OverlayMessageBubble';

interface OverlayResponseBoxProps {
  isVisible: boolean;
}

const OverlayResponseBox = ({ isVisible }: OverlayResponseBoxProps) => {
  const { messages } = useCowork();
  const scrollRef = useRef<HTMLDivElement>(null);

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

  return (
    <div
      ref={elementRef}
      onMouseDown={onMouseDown}
      style={{
        position: 'fixed',
        left: position.x,
        top: position.y,
        zIndex: 9999,
        width: 520,
        maxHeight: 400,
      }}
      className="
        overlay-animate-in cursor-grab active:cursor-grabbing font-family-satoshi
        bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
        border border-white/15
        rounded-2xl
        flex flex-col overflow-hidden
      "
    >
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-2 custom-scrollbar"
        style={{ maxHeight: 350 }}
      >
        {messages.map((msg, i) => (
          <OverlayMessageBubble key={i} message={msg} />
        ))}
      </div>
    </div>
  );
};

export default memo(OverlayResponseBox);
