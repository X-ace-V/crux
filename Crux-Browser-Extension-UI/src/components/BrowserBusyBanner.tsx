// components/BrowserBusyBanner.tsx
// Shown when the desktop app currently holds the browser-control lock. The
// composer is disabled in tandem (see ChatInput) so the user can't queue a
// browser action that the backend would reject.

import { useBrowserLock } from '../context/BrowserLockContext';
import { useTheme } from '../context/ThemeContext';

export default function BrowserBusyBanner() {
  const { busyByDesktop } = useBrowserLock();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  if (!busyByDesktop) return null;

  return (
    <div
      className={`mx-3 mt-2 mb-1 px-3 py-2 rounded-lg border text-xs font-satoshi leading-snug ${
        isDark
          ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
          : 'bg-amber-50 border-amber-300 text-amber-900'
      }`}
    >
      Chrome is being used by the desktop app. Stop that session to use it here.
    </div>
  );
}
