import { useRef, useState, useLayoutEffect, type ReactNode } from 'react';

interface FadeClipProps {
  children: ReactNode;
  /** Extra classes (e.g. text size, color, max-width). */
  className?: string;
  title?: string;
}

/**
 * Single-line text that fades its trailing edge (Chrome-style) instead of
 * cutting it with an ellipsis — but ONLY when the text actually overflows.
 *
 * The pure-CSS `.text-fade-clip` utility is correct for elements that fill
 * their track (flex-1 / block / grid 1fr): short text sits at the left and the
 * fade falls over empty space, so it's invisible when the text fits. For
 * content-hugging contexts — a `max-w` label, a toast box that shrinks to its
 * message — the element is only as wide as its text, so a static mask would
 * fade short text too. This component measures overflow (scrollWidth vs
 * clientWidth) and applies the mask only when there's something to clip.
 */
const FadeClip = ({ children, className = '', title }: FadeClipProps) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflowing(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children]);

  return (
    <span
      ref={ref}
      title={title}
      className={`overflow-hidden whitespace-nowrap ${overflowing ? 'text-fade-clip' : ''} ${className}`}
    >
      {children}
    </span>
  );
};

export default FadeClip;
