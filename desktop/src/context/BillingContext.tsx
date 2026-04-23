/**
 * Crux Pro billing state. One-time $15 purchase, tied to the authenticated
 * user. The backend Dodo webhook is the only thing that flips User.paidAt;
 * this context mirrors that state for the UI and drives three behaviors:
 *
 *   1. BillingSettings tab reads { paid, price } to render paywall vs active.
 *   2. Any 402 PAYMENT_REQUIRED from the local backend triggers a toast +
 *      navigation to /settings/billing (wired via setOnPaymentRequired).
 *   3. After checkout completes (dev-stub or Dodo webhook), refreshStatus
 *      re-fetches billing state AND forces a fresh JWT so the local
 *      backend's `paid` claim flips without a restart.
 *
 * The UI is expected to gate message-send actions at the source too (see
 * ChatInput) — the axios interceptor is the safety net, not the only gate.
 */

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { getBillingStatus, createCheckout, type BillingStatus } from '../api/billingApi';
import { ensureLocalToken } from '../api/authApi';
import { setOnPaymentRequired } from '../api/axiosClient';
import { useUser } from './UserContext';

interface BillingContextValue {
  status: BillingStatus | null;
  isPaid: boolean;
  isLoading: boolean;
  /** Toast state — null when nothing is showing. */
  toast: string | null;
  /** Fetch /api/billing/status and update state. Call after payment returns. */
  refreshStatus: () => Promise<void>;
  /** POST /api/billing/checkout and either (dev) flip paid OR return URL for external browser. */
  startCheckout: () => Promise<{ checkoutUrl?: string; devPaid?: boolean }>;
  /** Show the Billing toast + navigate to /settings/billing. */
  promptUpgrade: (message?: string) => void;
  /** Hide the current toast. */
  dismissToast: () => void;
}

// Default context used when no BillingProvider is mounted (e.g. the overlay
// window, which has no Router so can't host useNavigate). Calls become
// no-ops; the backend 402 gate still protects everything, users just
// won't see the toast/navigation UX in that window.
const defaultBillingContext: BillingContextValue = {
  status: null,
  isPaid: false,
  isLoading: false,
  toast: null,
  refreshStatus: async () => { /* no-op */ },
  startCheckout: async () => { throw new Error('BillingProvider not mounted'); },
  promptUpgrade: () => { /* no-op */ },
  dismissToast: () => { /* no-op */ },
};

const BillingContext = createContext<BillingContextValue>(defaultBillingContext);

const TOAST_AUTO_DISMISS_MS = 4000;
// While unpaid users sit on the Billing tab after clicking Upgrade, the
// webhook may still be in flight. Poll every few seconds so the UI flips
// from "Upgrade" to "Active" without a manual refresh.
const POLL_INTERVAL_MS = 3000;

export function BillingProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const navigate = useNavigate();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPaidRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    if (!user) return;
    try {
      const next = await getBillingStatus();
      setStatus(next);
      const paidNow = next.paid;
      // If paid flipped false → true, mint a fresh JWT so the local backend
      // sees the new `paid: true` claim without the user restarting the app.
      if (paidNow && !isPaidRef.current) {
        void ensureLocalToken({ force: true });
      }
      isPaidRef.current = paidNow;
    } catch (err) {
      // Failing silently is correct here — no billing info is a valid
      // transient state (network blip, hosted backend cold-start) and the
      // rest of the UI continues to work.
      console.warn('[billing] status fetch failed', err);
    }
  }, [user]);

  // Initial fetch once the user is known.
  useEffect(() => {
    if (!user) { setStatus(null); return; }
    void refreshStatus();
  }, [user, refreshStatus]);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(null);
  }, []);

  const promptUpgrade = useCallback((message?: string) => {
    setToast(message ?? 'Upgrade to Crux Pro to continue');
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_AUTO_DISMISS_MS);
    // Send them straight to the upgrade screen so they don't have to hunt
    // for it. Replace: true to avoid littering back-button history.
    navigate('/settings/billing', { replace: false });
  }, [navigate]);

  // Wire the axios 402 handler for the whole app's lifetime of this provider.
  useEffect(() => {
    setOnPaymentRequired(() => promptUpgrade('Upgrade to Crux Pro to send messages'));
    return () => { setOnPaymentRequired(null); };
  }, [promptUpgrade]);

  const startCheckout = useCallback(async () => {
    if (!user) throw new Error('Not signed in');
    setIsLoading(true);
    try {
      const res = await createCheckout();
      if (res.devPaid) {
        // Dev stub: user is already paid server-side. Refresh + reissue token.
        await refreshStatus();
      }
      return res;
    } finally {
      setIsLoading(false);
    }
  }, [user, refreshStatus]);

  // Background poll while the user is unpaid — so the UI flips automatically
  // the moment the real Dodo webhook lands on hosted, or the dev stub does.
  useEffect(() => {
    if (!user) return;
    if (status?.paid) return;              // No need to poll once paid
    const id = setInterval(() => { void refreshStatus(); }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [user, status?.paid, refreshStatus]);

  const value: BillingContextValue = {
    status,
    isPaid: status?.paid ?? false,
    isLoading,
    toast,
    refreshStatus,
    startCheckout,
    promptUpgrade,
    dismissToast,
  };

  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export function useBilling(): BillingContextValue {
  return useContext(BillingContext);
}
