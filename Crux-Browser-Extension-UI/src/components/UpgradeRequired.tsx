// components/UpgradeRequired.tsx
// Full-panel gate shown when the user is authenticated but not Crux Pro. The
// backend 402s every /agent/* call for these users, so the sidepanel offers
// nothing interactive here — just the upgrade path. Upgrading happens in the
// desktop app (single checkout surface), so the primary CTA deep-links there
// via crux://open, exactly like CompanionBanner.

import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

const DEEP_LINK = 'crux://open';
const DOWNLOAD_URL = 'https://crux.org.in';
const DEEP_LINK_TAB_CLOSE_DELAY_MS = 400;

const chromeTabs = (): any | null => (globalThis as any).chrome?.tabs || null;

// Open the deep link in a throwaway background tab — setting the sidepanel's
// own location to crux:// would navigate the panel away from the app.
const openDeepLink = () => {
  const tabs = chromeTabs();
  if (tabs?.create) {
    try {
      tabs.create({ url: DEEP_LINK, active: false }, (tab: any) => {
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

export default function UpgradeRequired() {
  const { recheckPaid } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [checking, setChecking] = useState(false);
  const [stillUnpaid, setStillUnpaid] = useState(false);

  const handleRecheck = async () => {
    setChecking(true);
    setStillUnpaid(false);
    try {
      const paid = await recheckPaid();
      // paid === true flips isPaid in context → this whole gate unmounts.
      if (!paid) setStillUnpaid(true);
    } finally {
      setChecking(false);
    }
  };

  const primaryBtn = isDark
    ? 'bg-white text-dark-bg hover:opacity-90'
    : 'bg-light-text-primary text-white hover:opacity-90';
  const secondaryBtn = isDark
    ? 'border border-[#333] text-white hover:bg-[#1f1f1f]'
    : 'border border-[#e0e0e0] text-light-text-primary hover:bg-gray-50';

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6 text-center font-satoshi">
      <div
        className={`w-full max-w-xs rounded-2xl border p-6 ${
          isDark ? 'bg-[#141414] border-[#2a2a2a]' : 'bg-white border-[#e8e8e8]'
        }`}
      >
        {/* Pro badge */}
        <div
          className={`mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full ${
            isDark ? 'bg-white/10' : 'bg-light-text-primary/10'
          }`}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={isDark ? 'text-white' : 'text-light-text-primary'}>
            <rect x="3" y="11" width="18" height="11" rx="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>

        <h2 className={`text-base font-semibold mb-1.5 ${isDark ? 'text-white' : 'text-light-text-primary'}`}>
          Crux Pro required
        </h2>
        <p className={`text-xs leading-relaxed mb-5 ${isDark ? 'text-dark-text-secondary' : 'text-light-text-secondary'}`}>
          Upgrade to Crux Pro in the desktop app to use the agent and the
          extension's features. Open Crux and go to{' '}
          <span className="font-medium">Settings → Billing → Upgrade</span>.
        </p>

        <button
          onClick={openDeepLink}
          className={`w-full rounded-lg px-4 py-2 text-sm font-medium cursor-pointer transition-opacity mb-2 ${primaryBtn}`}
        >
          Open Crux desktop app
        </button>

        <button
          onClick={handleRecheck}
          disabled={checking}
          className={`w-full rounded-lg px-4 py-2 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50 ${secondaryBtn}`}
        >
          {checking ? 'Checking…' : "I've already upgraded"}
        </button>

        {stillUnpaid && (
          <p className={`mt-3 text-[11px] leading-snug ${isDark ? 'text-amber-300/80' : 'text-amber-700'}`}>
            Still showing as not upgraded. If you just paired, re-pair from the
            desktop app to refresh — or{' '}
            <button onClick={openDownloadPage} className="underline cursor-pointer">
              get Crux
            </button>
            .
          </p>
        )}
      </div>
    </div>
  );
}
