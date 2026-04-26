// Cross-window handoff: the overlay (separate Electron BrowserWindow) writes
// the desired settings section here, then asks the main process to disable
// overlay mode. The main app, on receiving onOverlayModeChanged(false),
// reads and consumes this flag to navigate to the right settings tab.
// localStorage is shared between same-origin BrowserWindows, so this
// survives the overlay → main-window context switch.

const PENDING_SETTINGS_KEY = 'crux:pendingOpenSettings';

export const setPendingOverlaySettings = (section: string): void => {
  try {
    localStorage.setItem(PENDING_SETTINGS_KEY, section);
  } catch {
    // localStorage can be unavailable (privacy mode, quota) — failing here
    // just means the main app won't auto-navigate; user can click manually.
  }
};

export const consumePendingOverlaySettings = (): string | null => {
  try {
    const value = localStorage.getItem(PENDING_SETTINGS_KEY);
    if (value) localStorage.removeItem(PENDING_SETTINGS_KEY);
    return value;
  } catch {
    return null;
  }
};
