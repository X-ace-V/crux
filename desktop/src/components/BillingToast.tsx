/**
 * Top-anchored toast for billing events. Three kinds:
 *   - info    → upgrade prompts ("Upgrade to Crux Pro to send messages")
 *   - success → payment confirmed
 *   - error   → payment didn't confirm, checkout couldn't open, etc.
 *
 * Colors match the app-wide success/error toast pattern already used in
 * ConnectorsSettings — green for success, red for error — so billing
 * doesn't introduce a new visual language. Click-to-dismiss; auto-dismiss
 * handled in BillingContext.
 */

import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBilling, type BillingToastKind } from '../context/BillingContext';
import { useTheme } from '../context/ThemeContext';
import { useToastSlot } from './toastSlot';

interface ToastStyle {
  backgroundColor: string;
  border: string;
  color: string;
}

const toastStyle = (kind: BillingToastKind, isDark: boolean, isGlass: boolean): ToastStyle => {
  if (kind === 'success') {
    return {
      backgroundColor: isGlass
        ? 'rgba(22, 101, 52, 0.22)'
        : (isDark ? 'rgba(22, 101, 52, 0.50)' : 'rgba(187, 247, 208, 0.45)'),
      border: `1px solid ${isDark ? 'rgba(34, 197, 94, 0.50)' : 'rgba(74, 222, 128, 0.60)'}`,
      color: isDark ? '#86efac' : '#15803d',
    };
  }
  if (kind === 'error') {
    return {
      backgroundColor: isGlass
        ? 'rgba(127, 29, 29, 0.22)'
        : (isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)'),
      border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
      color: isDark ? '#fca5a5' : '#e07070',
    };
  }
  // info — amber warning, matches the app-wide warning palette so upgrade
  // prompts don't look like a different product from the rest of the
  // warning/error banners.
  return {
    backgroundColor: isGlass
      ? 'rgba(133, 100, 4, 0.22)'
      : (isDark ? 'rgba(133, 100, 4, 0.50)' : 'rgba(254, 243, 199, 0.75)'),
    border: `1px solid ${isDark ? 'rgba(202, 138, 4, 0.60)' : 'rgba(234, 179, 8, 0.55)'}`,
    color: isDark ? '#fde047' : '#8a6510',
  };
};

// Success toasts show no icon (text only) — only error/info carry a glyph.
const iconPath = (kind: BillingToastKind): string => {
  if (kind === 'error')   return 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z';
  return 'M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';
};

const BillingToast = () => {
  const { toast, dismissToast } = useBilling();
  const navigate = useNavigate();
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';

  // Only render if we hold the shared top-center slot (newest toast wins).
  const isTop = useToastSlot(!!toast);
  if (!toast || !isTop) return null;

  const isInfo = toast.kind === 'info';
  // Only the info (upgrade-prompt) kind navigates on body click — success
  // and error are already contextualised; no point yanking the user to
  // Billing after they pay or after a payment failure.
  const handleBodyClick = () => {
    if (!isInfo) return;
    dismissToast();
    navigate('/settings/billing');
  };

  const style = toastStyle(toast.kind, isDark, isGlass);
  // Glass: skip the per-toast backdrop-filter — the OS material (macOS
  // vibrancy / Win11 acrylic) already blurs behind it, and mounting a new blur
  // layer on top of that material re-rasters the whole window's blur stack for
  // a frame (visible flicker on toast appear). The translucent bg still reads
  // as glass. Solid mode keeps its normal in-app blur (no OS material there).
  const blur = isGlass ? undefined : 'blur(12px)';

  return (
    <div className="fixed top-0 left-0 right-0 z-9999 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in">
      <div
        className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
        style={{ ...style, borderRadius: 10, backdropFilter: blur, WebkitBackdropFilter: blur }}
      >
        {toast.kind !== 'success' && (
          <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d={iconPath(toast.kind)} />
          </svg>
        )}
        <button
          type="button"
          onClick={handleBodyClick}
          disabled={!isInfo}
          className={`flex items-center gap-1 text-left bg-transparent border-0 p-0 m-0 font-inherit ${isInfo ? 'cursor-pointer' : 'cursor-default'}`}
          style={{ color: 'inherit' }}
        >
          <span>{toast.message}</span>
          {isInfo && <span className="opacity-60 ml-1">→ Open Billing</span>}
        </button>
        <button
          type="button"
          onClick={dismissToast}
          className="ml-auto opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
          aria-label="Dismiss"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default memo(BillingToast);
