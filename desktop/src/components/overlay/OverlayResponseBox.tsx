import { useRef, useEffect } from 'react';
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
      x: Math.max(8, window.innerWidth / 2 - 200),
      y: Math.max(8, window.innerHeight / 2 - 200),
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
        width: 400,
        maxHeight: 400,
      }}
      className="
        overlay-animate-in cursor-move
        backdrop-blur-xl bg-white/10 dark:bg-[#1a1a1a]/70
        border border-white/15 dark:border-white/10
        shadow-2xl rounded-2xl
        flex flex-col overflow-hidden
      "
    >
      {/* Header */}
      <div className="px-4 py-2 border-b border-white/10 dark:border-white/5 shrink-0">
        <span className="text-xs font-family-satoshi text-light-text-secondary dark:text-dark-text-secondary">
          Response
        </span>
      </div>

      {/* Messages */}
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

export default OverlayResponseBox;
