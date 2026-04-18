// src/hooks/useLiveAssistHotkey.ts
// Wires Ctrl/Cmd + \ to fire a manual hint trigger when live mode is active.
// Scoped to the overlay window only — the listener attaches at mount and is
// removed on unmount, and we ignore the hotkey when live isn't running so
// it never steals the keystroke from other UI.

import { useEffect } from 'react';
import { useLiveAssistContextOptional } from '../context/LiveAssistContext';

const isManualTriggerCombo = (e: KeyboardEvent): boolean => {
  // Ctrl + \ on win/linux, Cmd + \ on mac. Backslash key code is 'Backslash'.
  const mod = e.ctrlKey || e.metaKey;
  return mod && e.code === 'Backslash';
};

export const useLiveAssistHotkey = (): void => {
  const liveAssist = useLiveAssistContextOptional();

  useEffect(() => {
    if (!liveAssist) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isManualTriggerCombo(e)) return;
      if (!liveAssist.isLive) return;
      e.preventDefault();
      e.stopPropagation();
      liveAssist.manualTrigger();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [liveAssist]);
};
