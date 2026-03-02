import { useEffect } from 'react';

export const useOverlayShortcut = (onToggle: () => void) => {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === ' ') {
        // Skip when focus is in input/textarea/contentEditable
        const active = document.activeElement;
        if (active) {
          const tag = active.tagName.toLowerCase();
          if (tag === 'input' || tag === 'textarea') return;
          if ((active as HTMLElement).isContentEditable) return;
        }
        e.preventDefault();
        onToggle();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onToggle]);
};
