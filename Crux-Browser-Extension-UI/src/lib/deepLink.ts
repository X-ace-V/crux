// lib/deepLink.ts
// Fire a crux:// deep link from inside the sidepanel.
//
// Direct location.href assignment is the reliable path: an external-protocol
// navigation never replaces the document — Chrome hands the URL to the OS and
// shows its "Open Crux?" dialog anchored to a visible window, inside the
// user's click gesture. The old throwaway-tab approach put that dialog in an
// INACTIVE background tab and destroyed it 400ms later, so first-time users
// (no "Always allow" remembered yet) saw nothing happen at all.

const FALLBACK_TAB_CLOSE_DELAY_MS = 3_000;

const chromeTabs = (): any | null => (globalThis as any).chrome?.tabs || null;

export const fireDeepLink = (url: string): void => {
  try {
    window.location.href = url;
    return;
  } catch { /* fall through */ }

  const tabs = chromeTabs();
  if (tabs?.create) {
    try {
      // active so the external-protocol dialog is actually visible; the long
      // delay gives the user time to click it before the tab is cleaned up.
      tabs.create({ url, active: true }, (tab: any) => {
        if (tab?.id != null) {
          setTimeout(() => {
            try { tabs.remove(tab.id); } catch { /* already gone */ }
          }, FALLBACK_TAB_CLOSE_DELAY_MS);
        }
      });
      return;
    } catch { /* fall through */ }
  }
  try { window.open(url, '_blank'); } catch { /* best effort */ }
};
