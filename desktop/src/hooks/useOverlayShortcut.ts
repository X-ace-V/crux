import { useEffect } from 'react';

const isMac = typeof navigator !== 'undefined' && navigator.platform.toUpperCase().includes('MAC');

export const useOverlayShortcut = (onToggle: () => void) => {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Cmd+Shift+O on macOS, Ctrl+Shift+O on Windows/Linux
      const modPressed = isMac ? e.metaKey : e.ctrlKey;
      if (modPressed && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        onToggle();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onToggle]);
};
