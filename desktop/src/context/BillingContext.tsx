/**
 * Crux Pro billing state. One-time $10 purchase, tied to the authenticated
 * user. The backend Dodo webhook is the only thing that flips User.paidAt;
 * this context mirrors that state for the UI and drives these behaviors:
 *
 *   1. BillingSettings tab reads { paid, price, payments } to render
 *      paywall / active / invoice-table states.
 *   2. Any 402 PAYMENT_REQUIRED from the local backend triggers an upgrade
 *      toast + navigation to /settings/billing.
 *   3. After checkout completes (dev-stub or Dodo webhook), refreshStatus
 *      re-fetches billing state AND forces a fresh JWT so the local
 *      backend's `paid` claim flips without a restart.
 *   4. Toasts carry a `kind` — 'info' / 'success' / 'error' — so the
 *      renderer can color them consistently with the rest of the app.
 *   5. When the Electron checkout window closes with "success" (return URL
 *      hit) but the webhook never lands within 45s, we surface a clear
 *      failure toast and reset the UI instead of spinning forever.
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
import {
  getBillingStatus,
  createCheckout,
  getPayments,
  type BillingStatus,
  type PaymentRow,
} from '../api/billingApi';
import { ensureLocalToken } from '../api/authApi';
import { setOnPaymentRequired } from '../api/axiosClient';
import { useUser } from './UserContext';

export type BillingToastKind = 'info' | 'success' | 'error';

export interface BillingToast {
  kind: BillingToastKind;
  message: string;
}

interface BillingContextValue {
  status: BillingStatus | null;
  isPaid: boolean;
  isLoading: boolean;
  payments: PaymentRow[];
  toast: BillingToast | null;
  /** True between checkout-window-success and webhook arrival (max 45s). */
  awaitingConfirmation: boolean;
  /** Fetch /api/billing/status and update state. Call after payment returns. */
  refreshStatus: () => Promise<void>;
  /** Fetch /api/billing/payments for the Invoice table. */
  refreshPayments: () => Promise<void>;
  /** POST /api/billing/checkout and either (dev) flip paid OR return URL for external browser. */
  startCheckout: () => Promise<{ checkoutUrl?: string; devPaid?: boolean }>;
  /** Called by BillingSettings after the Electron checkout window closes with a known outcome. */
  onCheckoutClosed: (outcome: 'success' | 'cancelled' | 'external' | 'error') => void;
  /** Abort an in-flight confirmation wait so the user can retry immediately. */
  cancelCheckout: () => void;
  /** Show the upgrade toast + navigate to /settings/billing. */
  promptUpgrade: (message?: string) => void;
  /** Show a transient toast without navigating. */
  showToast: (kind: BillingToastKind, message: string, autoDismissMs?: number) => void;
  /** Hide the current toast. */
  dismissToast: () => void;
}

// Default context used when no BillingProvider is mounted (e.g. a stray
// render outside the provider tree). Calls become no-ops; the backend 402
// gate still protects everything, the user just won't see toast UX there.
const defaultBillingContext: BillingContextValue = {
  status: null,
  isPaid: false,
  isLoading: false,
  payments: [],
  toast: null,
  awaitingConfirmation: false,
  refreshStatus: async () => { /* no-op */ },
  refreshPayments: async () => { /* no-op */ },
  startCheckout: async () => { throw new Error('BillingProvider not mounted'); },
  onCheckoutClosed: () => { /* no-op */ },
  cancelCheckout: () => { /* no-op */ },
  promptUpgrade: () => { /* no-op */ },
  showToast: () => { /* no-op */ },
  dismissToast: () => { /* no-op */ },
};

const BillingContext = createContext<BillingContextValue>(defaultBillingContext);

const DEFAULT_TOAST_MS = 4000;
const POLL_INTERVAL_MS = 3000;
// Webhook round-trip headroom from "payment confirmed on Dodo" through
// Svix dispatch → ngrok tunnel → backend HMAC verify → DB txn → frontend
// poll. Real-world p95 is ~3-5s; 45s is a generous ceiling so only genuine
// webhook-never-landing cases hit the failure toast.
const CONFIRMATION_TIMEOUT_MS = 45000;

export function BillingProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const navigate = useNavigate();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [toast, setToast] = useState<BillingToast | null>(null);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPaidRef = useRef(false);
  // Before the first status response, isPaidRef is a placeholder — not a
  // real prior state. Without this flag a paid user landing on app-open
  // triggered the "Payment successful" celebration every single session,
  // and we had no way to distinguish "first time seeing this user" from
  // "actual unpaid→paid transition".
  const hasSeenInitialStatus = useRef(false);

  const clearToastTimer = () => {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
  };
  const clearConfirmationTimer = () => {
    if (confirmationTimer.current) {
      clearTimeout(confirmationTimer.current);
      confirmationTimer.current = null;
    }
  };

  const showToast = useCallback(
    (kind: BillingToastKind, message: string, autoDismissMs?: number) => {
      setToast({ kind, message });
      clearToastTimer();
      // Errors persist until the user closes them — payment failures need
      // attention, not a 4 s glance. Other kinds keep the auto-fade default.
      const ms = autoDismissMs ?? (kind === 'error' ? 0 : DEFAULT_TOAST_MS);
      if (ms > 0) {
        toastTimer.current = setTimeout(() => setToast(null), ms);
      }
    },
    [],
  );

  const dismissToast = useCallback(() => {
    clearToastTimer();
    setToast(null);
  }, []);

  const refreshPayments = useCallback(async () => {
    if (!user) return;
    try {
      const rows = await getPayments();
      setPayments(rows);
    } catch (err) {
      console.warn('[billing] payments fetch failed', err);
    }
  }, [user]);

  const refreshStatus = useCallback(async () => {
    if (!user) return;
    try {
      const next = await getBillingStatus();
      setStatus(next);
      const paidNow = next.paid;

      if (!hasSeenInitialStatus.current) {
        // First status response of this session. Skip the celebration for
        // paid users — they already know they're subscribed. For unpaid
        // users, surface the upgrade prompt ONCE per machine (localStorage
        // gated); the 402 interceptor still nudges again when they try to
        // send a message.
        if (!paidNow) {
          try {
            const storageKey = `crux:billing-upgrade-seen:${user.id ?? user.email ?? ''}`;
            if (!localStorage.getItem(storageKey)) {
              localStorage.setItem(storageKey, '1');
              showToast('info', 'Upgrade to Crux Pro to unlock messaging', 6000);
            }
          } catch {
            // localStorage unavailable (private mode, etc.) — silently skip.
          }
        }
      } else if (paidNow && !isPaidRef.current) {
        // Genuine unpaid→paid transition during this session — real
        // post-checkout celebration.
        clearConfirmationTimer();
        setAwaitingConfirmation(false);
        void ensureLocalToken({ force: true });
        void refreshPayments();
        showToast('success', 'Payment successful. Crux Pro unlocked');
      }

      isPaidRef.current = paidNow;
      hasSeenInitialStatus.current = true;
    } catch (err) {
      console.warn('[billing] status fetch failed', err);
    }
  }, [user, showToast, refreshPayments]);

  // Initial fetch once the user is known. Reset both the "initial status
  // seen" flag and the paid tracker when the active user changes, so a
  // different sign-in on the same machine gets its own first-time prompt
  // rather than inheriting the prior user's state.
  useEffect(() => {
    if (!user) { setStatus(null); setPayments([]); return; }
    hasSeenInitialStatus.current = false;
    isPaidRef.current = false;
    void refreshStatus();
  }, [user, refreshStatus]);

  // When a user is already paid on first load, populate their invoice list.
  useEffect(() => {
    if (status?.paid) void refreshPayments();
  }, [status?.paid, refreshPayments]);

  // Mirror paid status into the Electron main process so the global shortcut
  // and tray paths can refuse overlay launches for unpaid users (the renderer
  // gate alone can't catch globalShortcut, which fires at the OS level).
  useEffect(() => {
    window.electronAPI?.setPaidStatus?.(!!status?.paid);
  }, [status?.paid]);

  const promptUpgrade = useCallback((message?: string) => {
    showToast('info', message ?? 'Upgrade to Crux Pro to continue');
    navigate('/settings/billing', { replace: false });
  }, [navigate, showToast]);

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
        await refreshStatus();
      }
      return res;
    } finally {
      setIsLoading(false);
    }
  }, [user, refreshStatus]);

  /**
   * Called by BillingSettings right after the Electron checkout window
   * closes (or browser fallback returns). Drives the awaiting-confirmation
   * state + the safety-net timeout that prevents the spinner from hanging.
   */
  const onCheckoutClosed = useCallback(
    (outcome: 'success' | 'cancelled' | 'external' | 'error') => {
      clearConfirmationTimer();

      if (outcome === 'success' || outcome === 'external') {
        // Return URL was hit OR we fell back to external browser. Either
        // way, we now wait for the webhook. Start the 45s safety timer.
        setAwaitingConfirmation(true);
        confirmationTimer.current = setTimeout(() => {
          // Re-read latest paid state via ref so we don't racing-close on
          // a paid-just-landed webhook.
          if (!isPaidRef.current) {
            setAwaitingConfirmation(false);
            showToast(
              'error',
              "Payment didn't confirm. If you were charged, refresh in a few seconds, otherwise please try again.",
            );
          }
        }, CONFIRMATION_TIMEOUT_MS);
        return;
      }

      if (outcome === 'cancelled') {
        setAwaitingConfirmation(false);
        showToast('info', 'Checkout cancelled. You can try again any time', 3000);
        return;
      }

      // error
      setAwaitingConfirmation(false);
      showToast('error', 'Could not open checkout. Please try again');
    },
    [showToast],
  );

  /**
   * User-driven cancel while we are waiting on the webhook. Clears the
   * safety timer and drops the awaiting-confirmation lock so the Pay button
   * is immediately clickable again. Background polling still runs, so a
   * payment that lands later is reconciled regardless of this cancel.
   */
  const cancelCheckout = useCallback(() => {
    clearConfirmationTimer();
    setAwaitingConfirmation(false);
    showToast('info', 'Checkout cancelled. You can try again any time', 3000);
  }, [showToast]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ status?: string }>).detail;
      const statusText = (detail?.status ?? '').toLowerCase();
      const failed = ['failed', 'failure', 'cancelled', 'canceled', 'cancel', 'error'].includes(statusText);
      onCheckoutClosed(failed ? 'cancelled' : 'success');
      void refreshStatus();
    };
    window.addEventListener('crux:billing-return', handler);
    return () => window.removeEventListener('crux:billing-return', handler);
  }, [onCheckoutClosed, refreshStatus]);

  // Background poll while the user is unpaid — so the UI flips automatically
  // the moment the real Dodo webhook lands on hosted, or the dev stub does.
  useEffect(() => {
    if (!user) return;
    if (status?.paid) return;              // No need to poll once paid
    const id = setInterval(() => { void refreshStatus(); }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [user, status?.paid, refreshStatus]);

  // Cleanup on unmount — unlikely but keeps linters + React strict-mode happy.
  useEffect(() => {
    return () => {
      clearToastTimer();
      clearConfirmationTimer();
    };
  }, []);

  const value: BillingContextValue = {
    status,
    isPaid: status?.paid ?? false,
    isLoading,
    payments,
    toast,
    awaitingConfirmation,
    refreshStatus,
    refreshPayments,
    startCheckout,
    onCheckoutClosed,
    cancelCheckout,
    promptUpgrade,
    showToast,
    dismissToast,
  };

  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export function useBilling(): BillingContextValue {
  return useContext(BillingContext);
}
