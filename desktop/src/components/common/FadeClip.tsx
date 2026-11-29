import { useRef, useState, useLayoutEffect, type ReactNode, type ElementType, type CSSProperties, type Ref } from 'react';

interface FadeClipProps {
  children: ReactNode;
  /** Extra classes (e.g. text size, color, max-width, flex-1). */
  className?: string;
  title?: string;
  /** Inline styles forwarded to the element (e.g. a dynamic color). */
  style?: CSSProperties;
  /** Render as something other than a <span> (e.g. 'div' / 'p') so block/flex
   *  layout is preserved when migrating an existing element. */
  as?: ElementType;
  /** Any other props (onClick, data-*, role, …) are forwarded to the element,
   *  so this is a true drop-in for a plain text span/div/p. */
  [key: string]: unknown;
}

/**
 * Single-line text that fades its trailing edge (Chrome-style) instead of
 * cutting it with an ellipsis — but ONLY when the text actually overflows.
 *
 * The pure-CSS `.text-fade-clip` utility fades the last 18px unconditionally,
 * which is invisible on elements that fill their track (the fade falls over
 * empty space) but visibly clips SHORT text in content-hugging contexts — a
 * menu row, a file name, a label that shrinks to its text (so a folder named
 * "a" looks faded). This component measures overflow (scrollWidth vs
 * clientWidth) and applies the mask only when there's genuinely something
 * hidden, so short/fitting text always renders crisp.
 */
const FadeClip = ({ children, className = '', title, style, as, ...rest }: FadeClipProps) => {
  const Tag = (as || 'span') as ElementType;
  const ref = useRef<HTMLElement>(null);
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
    <Tag
      ref={ref as Ref<HTMLElement>}
      title={title}
      style={style}
      className={`overflow-hidden whitespace-nowrap ${overflowing ? 'text-fade-clip' : ''} ${className}`}
      {...(rest as Record<string, unknown>)}
    >
      {children}
    </Tag>
  );
};

export default FadeClip;
