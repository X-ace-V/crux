/**
 * Crux Pro billing panel. Minimal, sectional layout — mirrors the other
 * Settings tabs in typography and spacing:
 *
 *   Unpaid:
 *     ┌──────────────────────────────────────────────────────┐
 *     │ Get the app                             [ Pay $10 ]  │
 *     │ Unlock the full app on desktop...                    │
 *     ├──────────────────────────────────────────────────────┤
 *
 *   Paid:
 *     ┌──────────────────────────────────────────────────────┐
 *     │ Owned                                        $10.00  │
 *     │ Purchased on April 23, 2026                          │
 *     ├──────────────────────────────────────────────────────┤
 *     │ Invoice                                              │
 *     │ DATE          TOTAL    STATUS    ACTIONS             │
 *     │ Apr 23, 2026  $10.00   Paid        View              │
 *
 * Confirming state ("awaiting webhook") is a subtle inline notice above
 * the product row so the user isn't yanked into a full-screen spinner.
 * The 45-second failure safety net lives in BillingContext.
 */

import { memo, useCallback } from 'react';
import { useBilling } from '../../context/BillingContext';
import { useTheme } from '../../context/ThemeContext';
import { openExternalUrl } from '../../utils/openExternal';

const dateLong = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

const dateShort = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

const formatMoney = (amount: number, currency: string): string => {
  // amount is minor units (cents); format in locale default
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount / 100);
  } catch {
    return `$${(amount / 100).toFixed(2)}`;
  }
};

const statusLabel = (status: string): string => {
  if (status === 'paid') return 'Paid';
  if (status === 'refunded') return 'Refunded';
  if (status === 'disputed') return 'Disputed';
  return status;
};

/** Open the Dodo-hosted invoice in the user's native browser (it's a PDF). */
const openInvoice = (url: string | null) => {
  if (!url) return;
  openExternalUrl(url);
};

/**
 * Open Dodo's hosted checkout in the user's default browser. The hosted
 * /billing/return page bounces back into the desktop app via crux:// once
 * payment succeeds; BillingContext's status poll + the deep-link handler
 * reconcile state. Confirmation timeout/toasts live in BillingContext.
 */
const openCheckout = async (url: string): Promise<'external'> => {
  openExternalUrl(url);
  return 'external';
};

const BillingSettings = () => {
  const {
    status,
    isPaid,
    isLoading,
    payments,
    awaitingConfirmation,
    startCheckout,
    onCheckoutClosed,
    cancelCheckout,
    showToast,
  } = useBilling();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const handleUpgrade = useCallback(async () => {
    try {
      const res = await startCheckout();
      if (res.checkoutUrl) {
        const outcome = await openCheckout(res.checkoutUrl);
        onCheckoutClosed(outcome);
      }
      // devPaid branch: BillingContext already refreshed + reissued JWT +
      // surfaced the success toast. Nothing else to do here.
    } catch (err) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      showToast('error', axiosErr?.response?.data?.error ?? 'Could not start checkout');
    }
  }, [startCheckout, onCheckoutClosed, showToast]);

  // ── Initial load (status unknown) — keep the layout stable with a faint
  //    placeholder so the tab doesn't flash ──
  if (!status) {
    return (
      <div>
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          <span className="shimmer-muted">Loading billing</span>
        </p>
      </div>
    );
  }

  // ── Shared row — title + description on the left, action on the right ──
  const ProductRow = () => {
    if (isPaid) {
      return (
        <div className="flex items-start justify-between gap-6">
          <div>
            <h3 className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Owned
            </h3>
            <p className="mt-1 text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              {status.paidAt ? `Purchased on ${dateLong(status.paidAt)}` : 'Crux Pro active'}
            </p>
          </div>
          <div className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi whitespace-nowrap">
            {status.price.display}
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-start justify-between gap-6">
        <div>
          <h3 className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi">
            Get the app
          </h3>
          <p className="mt-1 text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi max-w-md">
            Unlock the full app to use on desktop, Discord, WhatsApp and Telegram.
          </p>
        </div>
        <div className="shrink-0 flex items-center gap-2">
          {awaitingConfirmation && (
            <button
              type="button"
              onClick={cancelCheckout}
              className="px-4 py-2 rounded-lg text-sm font-semibold font-family-satoshi transition-colors cursor-pointer border border-light-text-secondary/30 dark:border-dark-text-secondary/30 text-light-text-secondary dark:text-dark-text-secondary hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={handleUpgrade}
            disabled={isLoading || awaitingConfirmation}
            style={{
              backgroundColor: isDark ? '#faf9f5' : '#141414',
              color: isDark ? '#141414' : '#faf9f5',
            }}
            className="px-5 py-2 rounded-lg text-sm font-semibold font-family-satoshi transition-opacity cursor-pointer hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isLoading
              ? <span className="shimmer-invert">Processing</span>
              : awaitingConfirmation
                ? <span className="shimmer-invert">Confirming</span>
                : `Pay ${status.price.display}`}
          </button>
        </div>
      </div>
    );
  };

  // ── Confirming notice (only while waiting for webhook) ──
  const ConfirmingNotice = () =>
    !isPaid && awaitingConfirmation ? (
      <div className="mb-4 flex items-center gap-2 text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
        <span className="shimmer-muted">Confirming your payment… this usually takes a few seconds.</span>
      </div>
    ) : null;

  return (
    <div className="max-w-3xl">
      <h2 className="text-xl font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-6">
        Billing
      </h2>

      <ConfirmingNotice />

      <ProductRow />

      <hr className="my-6 border-t border-light-text-secondary/20 dark:border-dark-text-secondary/20" />

      {/* Invoice table — only meaningful once the user has at least one payment */}
      {isPaid && (
        <section>
          <h3 className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-4">
            Invoice
          </h3>

          {payments.length === 0 ? (
            <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              No invoices yet.
            </p>
          ) : (
            <div role="table" className="font-family-satoshi text-sm">
              {/* Header row */}
              <div
                role="row"
                className="grid grid-cols-[1.5fr_1fr_1fr_0.7fr] gap-4 pb-2 text-xs uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary"
              >
                <div role="columnheader">Date</div>
                <div role="columnheader">Total</div>
                <div role="columnheader">Status</div>
                <div role="columnheader" className="text-right">Actions</div>
              </div>

              {/* Body rows */}
              {payments.map((p) => (
                <div
                  key={p.id}
                  role="row"
                  className="grid grid-cols-[1.5fr_1fr_1fr_0.7fr] gap-4 py-3 border-t border-light-text-secondary/15 dark:border-dark-text-secondary/15 text-light-text-primary dark:text-white"
                >
                  <div role="cell">{dateShort(p.createdAt)}</div>
                  <div role="cell">{formatMoney(p.amount, p.currency)}</div>
                  <div
                    role="cell"
                    className={
                      p.status === 'refunded'
                        ? 'text-light-text-secondary dark:text-dark-text-secondary'
                        : p.status === 'disputed'
                          ? 'text-red-500 dark:text-red-400'
                          : 'text-light-text-primary dark:text-white'
                    }
                  >
                    {statusLabel(p.status)}
                  </div>
                  <div role="cell" className="text-right">
                    {p.invoiceUrl ? (
                      <button
                        type="button"
                        onClick={() => openInvoice(p.invoiceUrl)}
                        className="underline underline-offset-2 text-light-text-primary dark:text-white hover:opacity-70 cursor-pointer"
                      >
                        View
                      </button>
                    ) : (
                      <span className="text-light-text-secondary/60 dark:text-dark-text-secondary/60">-</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default memo(BillingSettings);
