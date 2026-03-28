import { useCallback, useRef } from 'react';

const MIN_HEIGHT = 48;
const MAX_HEIGHT = 200;

export function useAutoResize() {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const resize = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = `${MIN_HEIGHT}px`;
    const scrollH = ta.scrollHeight;
    ta.style.height = `${Math.min(Math.max(scrollH, MIN_HEIGHT), MAX_HEIGHT)}px`;
  }, []);

  const reset = useCallback(() => {
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = `${MIN_HEIGHT}px`;
    }
  }, []);

  return { textareaRef, resize, reset };
}
