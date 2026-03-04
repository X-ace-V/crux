import { useCallback, useRef, useEffect, useState } from 'react';

type Direction = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const HANDLE_SIZE = 6;

const cursorMap: Record<Direction, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  sw: 'nesw-resize',
};

const handlePositions: Record<Direction, React.CSSProperties> = {
  n:  { top: 0, left: HANDLE_SIZE, right: HANDLE_SIZE, height: HANDLE_SIZE },
  s:  { bottom: 0, left: HANDLE_SIZE, right: HANDLE_SIZE, height: HANDLE_SIZE },
  e:  { right: 0, top: HANDLE_SIZE, bottom: HANDLE_SIZE, width: HANDLE_SIZE },
  w:  { left: 0, top: HANDLE_SIZE, bottom: HANDLE_SIZE, width: HANDLE_SIZE },
  ne: { top: 0, right: 0, width: HANDLE_SIZE * 2, height: HANDLE_SIZE * 2 },
  nw: { top: 0, left: 0, width: HANDLE_SIZE * 2, height: HANDLE_SIZE * 2 },
  se: { bottom: 0, right: 0, width: HANDLE_SIZE * 2, height: HANDLE_SIZE * 2 },
  sw: { bottom: 0, left: 0, width: HANDLE_SIZE * 2, height: HANDLE_SIZE * 2 },
};

const MIN_WIDTH = 400;
const MIN_HEIGHT = 300;

const WindowResizeHandles = () => {
  const dragging = useRef<{
    direction: Direction;
    startX: number;
    startY: number;
    startBounds: { x: number; y: number; width: number; height: number };
  } | null>(null);

  const handleMouseDown = useCallback(async (direction: Direction, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const bounds = await window.electronAPI?.getWindowBounds?.();
    if (!bounds) return;

    dragging.current = {
      direction,
      startX: e.screenX,
      startY: e.screenY,
      startBounds: bounds,
    };
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!dragging.current) return;

      const { direction, startX, startY, startBounds } = dragging.current;
      const dx = e.screenX - startX;
      const dy = e.screenY - startY;

      const newBounds = { ...startBounds };

      if (direction.includes('e')) {
        newBounds.width = Math.max(MIN_WIDTH, startBounds.width + dx);
      }
      if (direction.includes('w')) {
        const newW = Math.max(MIN_WIDTH, startBounds.width - dx);
        newBounds.x = startBounds.x + startBounds.width - newW;
        newBounds.width = newW;
      }
      if (direction.includes('s')) {
        newBounds.height = Math.max(MIN_HEIGHT, startBounds.height + dy);
      }
      if (direction === 'n' || direction === 'ne' || direction === 'nw') {
        const newH = Math.max(MIN_HEIGHT, startBounds.height - dy);
        newBounds.y = startBounds.y + startBounds.height - newH;
        newBounds.height = newH;
      }

      window.electronAPI?.setWindowBounds?.(newBounds);
    };

    const handleMouseUp = () => {
      dragging.current = null;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const cleanup = window.electronAPI?.onMaximizeChanged?.((isMaximized) => {
      setMaximized(isMaximized);
    });
    return () => cleanup?.();
  }, []);

  // Only render in Electron, and not when maximized
  if (!window.electronAPI || maximized) return null;

  return (
    <>
      {(Object.keys(handlePositions) as Direction[]).map((dir) => (
        <div
          key={dir}
          onMouseDown={(e) => handleMouseDown(dir, e)}
          style={{
            position: 'fixed',
            ...handlePositions[dir],
            cursor: cursorMap[dir],
            zIndex: 99999,
          }}
        />
      ))}
    </>
  );
};

export default WindowResizeHandles;
