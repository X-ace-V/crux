// components/CompanionBanner.tsx
// Persistent banner shown when the sidepanel is authenticated but the local
// desktop app isn't reachable. Gives the user three exits:
//   - Open Crux    → triggers the crux:// deep link (OS hands it to the app)
//   - Retry        → on-demand probe without waiting for the next tick
//   - Download     → navigates to the public download page
//
// Opens the deep link via a throwaway Chrome tab because setting
// window.location.href on the sidepanel would navigate the panel itself
// away from the app.

import { useBackendStatus } from '../context/BackendStatusContext';
import { useTheme } from '../context/ThemeContext';

// TODO(release): replace with the real marketing/download URL.
const DOWNLOAD_URL = 'https://crux.org.in';
const DEEP_LINK = 'crux://open';
const DEEP_LINK_TAB_CLOSE_DELAY_MS = 400;

const chromeTabs = (): any | null => (globalThis as any).chrome?.tabs || null;

const openDeepLink = () => {
  const tabs = chromeTabs();
  if (tabs?.create) {
    try {
      tabs.create({ url: DEEP_LINK, active: false }, (tab: any) => {
        // OS protocol handler takes over; the tab itself is empty. Close it
        // so the user isn't left with a stranded blank tab if the handler
        // doesn't fire (app not installed).
        if (tab?.id != null) {
          setTimeout(() => {
            try { tabs.remove(tab.id); } catch { /* already gone */ }
          }, DEEP_LINK_TAB_CLOSE_DELAY_MS);
        }
      });
      return;
    } catch { /* fall through */ }
  }
  try { window.open(DEEP_LINK, '_blank'); } catch { /* best effort */ }
};

const openDownloadPage = () => {
  const tabs = chromeTabs();
  if (tabs?.create) {
    try { tabs.create({ url: DOWNLOAD_URL }); return; } catch { /* fall through */ }
  }
  window.open(DOWNLOAD_URL, '_blank');
};

export default function CompanionBanner() {
  const { online, checking, recheck } = useBackendStatus();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // Hide until we have a confirmed "offline" — don't flash the banner during
  // the first probe when online is still null.
  if (online !== false) return null;

  const baseBtn = 'shrink-0 px-2 py-1 rounded-md text-xs transition-colors cursor-pointer disabled:opacity-50';

  return (
    <div
      className={`mx-3 mt-2 mb-1 px-3 py-2 rounded-lg border text-xs font-satoshi flex items-center gap-2 ${
        isDark
          ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
          : 'bg-amber-50 border-amber-300 text-amber-900'
      }`}
    >
      <span className="flex-1 leading-snug">
        {checking
          ? 'Looking for the Crux desktop app…'
          : "Crux desktop app isn't running."}
      </span>
      <button
        onClick={openDeepLink}
        className={`${baseBtn} ${isDark ? 'bg-amber-500/20 hover:bg-amber-500/30' : 'bg-amber-200/60 hover:bg-amber-200'}`}
        title="Open Crux"
      >
        Open
      </button>
      <button
        onClick={recheck}
        disabled={checking}
        className={`${baseBtn} ${isDark ? 'hover:bg-amber-500/15' : 'hover:bg-amber-200/50'}`}
        title="Check again"
      >
        Retry
      </button>
      <button
        onClick={openDownloadPage}
        className={`${baseBtn} ${isDark ? 'hover:bg-amber-500/15' : 'hover:bg-amber-200/50'}`}
        title="Download Crux"
      >
        Download
      </button>
    </div>
  );
}
