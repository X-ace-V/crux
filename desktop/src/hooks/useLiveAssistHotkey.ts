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

// Cmd/Ctrl + M to toggle audio capture pause without leaving live mode.
// Matches the convention used by Zoom, Teams, etc. for "mute".
const isMuteCombo = (e: KeyboardEvent): boolean => {
  const mod = e.ctrlKey || e.metaKey;
  // KeyM (physical key) is preferable to e.key === 'm' so it works regardless
  // of keyboard layout. Avoids triggering on Cmd+Shift+M etc.
  return mod && !e.shiftKey && !e.altKey && e.code === 'KeyM';
};

// Cmd/Ctrl + K toggles the text-only typing pill — a quick way to send a
// typed message to Live Assist without speaking. Only fires while live mode
// is active so it never hijacks the key outside this context.
const isTypingComboToggle = (e: KeyboardEvent): boolean => {
  const mod = e.ctrlKey || e.metaKey;
  return mod && !e.shiftKey && !e.altKey && e.code === 'KeyK';
};

export const useLiveAssistHotkey = (): void => {
  const liveAssist = useLiveAssistContextOptional();

  useEffect(() => {
    if (!liveAssist) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!liveAssist.isLive) return;
      if (isManualTriggerCombo(e)) {
        e.preventDefault();
        e.stopPropagation();
        liveAssist.manualTrigger();
        return;
      }
      if (isMuteCombo(e)) {
        e.preventDefault();
        e.stopPropagation();
        liveAssist.toggleAudioPause();
        return;
      }
      if (isTypingComboToggle(e)) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('crux-toggle-live-type'));
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [liveAssist]);
};
