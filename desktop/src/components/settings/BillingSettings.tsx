/**
 * Crux Pro billing panel. One-time $15 purchase, gated server-side by the
 * 402 PAYMENT_REQUIRED middleware on /api/chat and friends. See
 * backend/payments/ for the payments module and BillingContext.tsx for the
 * state this component reads from.
 *
 * States:
 *   loading    → spinner (first render, status unknown)
 *   unpaid     → paywall card + Upgrade button
 *   processing → "Confirming your payment..." (between click and webhook)
 *   paid       → confirmation card with purchase date
 */

import { memo, useState } from 'react';
import { useBilling } from '../../context/BillingContext';
import { useTheme } from '../../context/ThemeContext';
import { openExternalUrl } from '../../utils/openExternal';

/**
 * Prefer Electron's in-app checkout window (keeps the user inside the
 * desktop app) and fall back to external browser only when running the
 * plain-Vite dev build that has no Electron bridge. Returns true if the
 * checkout window reached the success redirect, false otherwise. The
 * billing status poll is the authoritative source regardless — this just
 * drives UX state (hide the "confirming..." spinner on cancel).
 */
const openCheckout = async (url: string): Promise<'success' | 'cancelled' | 'external'> => {
  const electron = (window as any).electronAPI as Window['electronAPI'];
  if (electron?.openCheckoutWindow) {
    const result = await electron.openCheckoutWindow(url);
    if (result.status === 'success') return 'success';
    if (result.status === 'cancelled') return 'cancelled';
    return 'cancelled';
  }
  openExternalUrl(url);
  return 'external';
};

const BillingSettings = () => {
  const { status, isPaid, isLoading, startCheckout } = useBilling();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // Awaiting webhook confirmation — after user returns from Dodo's hosted
  // checkout, BillingContext polls every 3s until paid flips true.
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleUpgrade = async () => {
    setErrorMessage(null);
    try {
      const res = await startCheckout();
      if (res.checkoutUrl) {
        // Real Dodo flow — open the hosted checkout inside an Electron
        // BrowserWindow so the user stays in-app. Flip to the "confirming"
        // state immediately; the Electron window + BillingContext's poll
        // handle the rest.
        setAwaitingWebhook(true);
        const outcome = await openCheckout(res.checkoutUrl);
        // User closed the window before paying → reset UI so they can retry.
        // The poll is still running in the background; if the payment did
        // in fact land later, it'll flip the tab to Active anyway.
        if (outcome === 'cancelled') {
          setAwaitingWebhook(false);
        }
      }
      // devPaid branch: BillingContext already refreshed + reissued JWT.
    } catch (err) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      setErrorMessage(axiosErr?.response?.data?.error ?? 'Could not start checkout');
    }
  };

  // ── Initial load ──
  if (!status) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="w-5 h-5 border-2 border-light-text-secondary dark:border-dark-text-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // ── Paid state ──
  if (isPaid) {
    const paidOn = status.paidAt
      ? new Date(status.paidAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
      : '';
    return (
      <div className="max-w-lg mx-auto p-6 space-y-6">
        <div
          className="p-6 rounded-xl"
          style={{
            backgroundColor: isDark ? 'rgba(22, 163, 74, 0.10)' : 'rgba(22, 163, 74, 0.06)',
            border: `1.5px solid ${isDark ? 'rgba(74, 222, 128, 0.35)' : 'rgba(22, 163, 74, 0.25)'}`,
          }}
        >
          <div className="flex items-center gap-2 mb-2">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="#16a34a" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
            </svg>
            <h3 className="font-family-satoshi font-semibold text-lg text-light-text-primary dark:text-dark-text-primary">
              Crux Pro — Active
            </h3>
          </div>
          {paidOn && (
            <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary">
              Purchased on {paidOn}
            </p>
          )}
          <p className="mt-3 text-sm text-light-text-secondary dark:text-dark-text-secondary">
            You have full access to Crux. Thanks for supporting indie dev.
          </p>
        </div>
      </div>
    );
  }

  // ── Awaiting webhook (post-checkout, pre-confirmation) ──
  if (awaitingWebhook) {
    return (
      <div className="max-w-lg mx-auto p-6">
        <div
          className="p-6 rounded-xl text-center"
          style={{
            backgroundColor: isDark ? 'rgba(2, 111, 214, 0.10)' : 'rgba(2, 111, 214, 0.06)',
            border: `1.5px solid ${isDark ? 'rgba(96, 165, 250, 0.35)' : 'rgba(2, 111, 214, 0.25)'}`,
          }}
        >
          <div className="inline-block w-6 h-6 border-2 border-[#016fd6] border-t-transparent rounded-full animate-spin mb-3" />
          <h3 className="font-family-satoshi font-semibold text-lg text-light-text-primary dark:text-dark-text-primary mb-1">
            Confirming your payment...
          </h3>
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary">
            This usually takes a few seconds. You can close this tab — we'll unlock the app as soon as it lands.
          </p>
        </div>
      </div>
    );
  }

  // ── Unpaid (paywall) ──
  return (
    <div className="max-w-lg mx-auto p-6 space-y-4">
      <div
        className="p-6 rounded-xl"
        style={{
          backgroundColor: isDark ? 'rgba(15, 23, 42, 0.40)' : 'rgba(255, 255, 255, 0.70)',
          border: `1.5px solid ${isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(203, 213, 225, 0.80)'}`,
        }}
      >
        <h2 className="font-family-satoshi font-semibold text-2xl text-light-text-primary dark:text-dark-text-primary">
          Crux Pro
        </h2>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="font-family-satoshi font-bold text-4xl text-light-text-primary dark:text-dark-text-primary">
            {status.price.display}
          </span>
          <span className="text-sm text-light-text-secondary dark:text-dark-text-secondary">
            one-time · yours forever
          </span>
        </div>

        <ul className="mt-5 space-y-2 text-sm text-light-text-primary dark:text-dark-text-primary">
          <li className="flex gap-2">
            <span className="text-[#016fd6]">✓</span>
            <span>Unlimited chat sessions with any agent</span>
          </li>
          <li className="flex gap-2">
            <span className="text-[#016fd6]">✓</span>
            <span>Bring your own API keys — you only pay Crux once</span>
          </li>
          <li className="flex gap-2">
            <span className="text-[#016fd6]">✓</span>
            <span>All MCP connectors and skills unlocked</span>
          </li>
          <li className="flex gap-2">
            <span className="text-[#016fd6]">✓</span>
            <span>Pay once — no subscription, no renewals</span>
          </li>
        </ul>

        <button
          type="button"
          onClick={handleUpgrade}
          disabled={isLoading}
          className="mt-6 w-full py-3 font-family-satoshi font-semibold text-sm rounded-lg transition-all disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          style={{
            backgroundColor: '#016fd6',
            color: '#ffffff',
          }}
        >
          {isLoading ? 'Starting checkout…' : `Upgrade to Crux Pro — ${status.price.display}`}
        </button>

        {errorMessage && (
          <p className="mt-3 text-sm text-red-500 text-center">{errorMessage}</p>
        )}

        <p className="mt-4 text-xs text-center text-light-text-secondary dark:text-dark-text-secondary">
          {status.devStub
            ? 'Dev stub active — clicking Upgrade unlocks instantly without payment.'
            : 'Secure checkout by DodoPayments. Cards, UPI, Apple Pay, Google Pay accepted.'}
        </p>
      </div>
    </div>
  );
};

export default memo(BillingSettings);
