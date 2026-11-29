import { useState, useCallback, useRef, useEffect } from 'react';

interface Position {
  x: number;
  y: number;
}

interface UseDraggableOptions {
  initialPosition: Position;
  /** Minimum distance from viewport edges */
  padding?: number;
}

export const useDraggable = ({ initialPosition, padding = 8 }: UseDraggableOptions) => {
  const [position, setPosition] = useState<Position>(initialPosition);
  const isDragging = useRef(false);
  const dragOffset = useRef<Position>({ x: 0, y: 0 });
  const elementRef = useRef<HTMLDivElement | null>(null);

  const clampToViewport = useCallback((x: number, y: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - padding;
    const maxY = window.innerHeight - rect.height - padding;
    return {
      x: Math.max(padding, Math.min(x, maxX)),
      y: Math.max(padding, Math.min(y, maxY)),
    };
  }, [padding]);

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    // Only handle left click, don't drag from interactive elements
    if (e.button !== 0) return;
    const tag = (e.target as HTMLElement).tagName.toLowerCase();
    if (['input', 'textarea', 'button', 'select', 'a'].includes(tag)) return;
    if ((e.target as HTMLElement).closest('button, a, input, textarea, select')) return;

    e.preventDefault();
    isDragging.current = true;
    dragOffset.current = {
      x: e.clientX - position.x,
      y: e.clientY - position.y,
    };
    document.body.style.userSelect = 'none';
  }, [position]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!isDragging.current || !elementRef.current) return;
      const rawX = e.clientX - dragOffset.current.x;
      const rawY = e.clientY - dragOffset.current.y;
      const clamped = clampToViewport(rawX, rawY, elementRef.current);
      setPosition(clamped);
    };

    const onMouseUp = () => {
      if (isDragging.current) {
        isDragging.current = false;
        document.body.style.userSelect = '';
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [clampToViewport]);

  return { position, setPosition, onMouseDown, elementRef };
};
