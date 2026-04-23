/**
 * Top-anchored toast that surfaces "Upgrade to Crux Pro" prompts. Visual
 * language matches WorkspaceToast — pill-shaped, blurred background, accent
 * border — so users recognise it as a lightweight system hint rather than
 * an error.
 *
 * Mounted once in App.tsx / OverlayApp.tsx (via BillingProvider), reads its
 * message from useBilling(). Dismissing on click gives the user a quick
 * escape hatch; the provider also auto-dismisses after 4s.
 */

import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBilling } from '../context/BillingContext';
import { useTheme } from '../context/ThemeContext';

const BillingToast = () => {
  const { toast, dismissToast } = useBilling();
  const navigate = useNavigate();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  if (!toast) return null;

  const handleClick = () => {
    dismissToast();
    navigate('/settings/billing');
  };

  return (
    <div className="fixed top-0 left-0 right-0 z-9999 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in">
      <button
        type="button"
        onClick={handleClick}
        className="pointer-events-auto flex items-center gap-2.5 py-3 px-5 font-family-satoshi text-sm font-medium max-w-2xl cursor-pointer"
        style={{
          backgroundColor: isDark ? 'rgba(30, 41, 59, 0.85)' : 'rgba(255, 255, 255, 0.92)',
          border: `1.5px solid ${isDark ? 'rgba(148, 163, 184, 0.40)' : 'rgba(203, 213, 225, 0.90)'}`,
          borderRadius: 10,
          color: '#016fd6',
          backdropFilter: 'blur(12px)',
        }}
      >
        <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
        </svg>
        <span>{toast}</span>
        <span className="opacity-60 ml-1">→ Open Billing</span>
      </button>
    </div>
  );
};

export default memo(BillingToast);
