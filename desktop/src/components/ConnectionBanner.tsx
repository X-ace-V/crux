import { memo, useEffect, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTheme } from '../context/ThemeContext';
import { classifyError } from '../utils/errors';

/**
 * App-wide connection / error banner. Renders nothing when everything is fine,
 * an amber "Reconnecting…" banner during the SSE reconnect cycle, a red
 * "Network connection timed out" banner once retries are exhausted, and a
 * generic error banner for any chat-level error. Lifted out of ChatPage so
 * the same UX is visible from Settings, Search, and any other route the user
 * happens to be on when their connection drops.
 */
const ConnectionBanner = () => {
  const {
    isConnected,
    reconnectState,
    reconnectAttempt,
    maxReconnectAttempts,
    manualReconnect,
    error: chatError,
  } = useWorkspace();
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';
  // No per-banner backdrop-filter: in glass the OS material (macOS vibrancy /
  // Win11 acrylic) already blurs everything behind the window, and mounting a
  // new blur layer on top of it re-rasters the whole window's blur stack for a
  // frame — a full-window flicker the instant this banner appears (e.g. on a
  // network error). The translucent background reads as glass on its own. Solid
  // mode never had a blur here either.

  const isReconnecting = reconnectState === 'reconnecting';
  const isDisconnected = reconnectState === 'disconnected';
  const sseDown = isConnected === false && !isReconnecting && !isDisconnected;
  const hasError = !!chatError;
  const shouldShow = isReconnecting || isDisconnected || sseDown || hasError;

  // Per-banner-kind dismiss memory: dismissing a "reconnecting" banner stays
  // dismissed for that kind only — when the state moves on (disconnected /
  // error), the new banner shows up fresh. Resets when the connection truly
  // recovers.
  const [dismissedBannerKind, setDismissedBannerKind] = useState<
    'reconnecting' | 'disconnected' | 'error' | null
  >(null);
  useEffect(() => {
    if (reconnectState === 'connected' && !chatError && isConnected !== false) {
      setDismissedBannerKind(null);
    }
  }, [reconnectState, chatError, isConnected]);

  if (!shouldShow) return null;

  const bannerKind: 'reconnecting' | 'disconnected' | 'error' = isReconnecting
    ? 'reconnecting'
    : isDisconnected
      ? 'disconnected'
      : 'error';
  if (dismissedBannerKind === bannerKind) return null;
  const dismissBanner = () => setDismissedBannerKind(bannerKind);

  const STYLES = {
    error: {
      backgroundColor: isGlass
        ? 'rgba(127, 29, 29, 0.22)'
        : (isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)'),
      border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
      borderRadius: 10,
      color: isDark ? '#fca5a5' : '#e07070',
    },
    warning: {
      backgroundColor: isGlass
        ? 'rgba(133, 100, 4, 0.22)'
        : (isDark ? 'rgba(133, 100, 4, 0.45)' : 'rgba(254, 243, 199, 0.60)'),
      border: `1px solid ${isDark ? 'rgba(202, 138, 4, 0.55)' : 'rgba(234, 179, 8, 0.50)'}`,
      borderRadius: 10,
      color: isDark ? '#fde047' : '#a16207',
    },
  };

  if (isReconnecting) {
    return (
      <div className="fixed top-0 left-0 right-0 z-40 pointer-events-none flex flex-col items-center pt-12 px-4">
        <div
          className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
          style={STYLES.warning}
        >
          <svg
            className="w-4 h-4 shrink-0 animate-spin"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" d="M12 2a10 10 0 0 1 10 10" />
          </svg>
          <span>
            Reconnecting... ({reconnectAttempt}/{maxReconnectAttempts})
          </span>
          <button
            onClick={dismissBanner}
            className="ml-2 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
            aria-label="Dismiss"
          >
            <svg
              className="w-3.5 h-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  if (isDisconnected) {
    return (
      <div className="fixed top-0 left-0 right-0 z-40 pointer-events-none flex flex-col items-center pt-12 px-4">
        <div
          className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
          style={STYLES.error}
        >
          <span>Network connection timed out</span>
          <button
            onClick={manualReconnect}
            className="ml-2 px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer"
            style={{
              backgroundColor: isDark ? 'rgba(185, 28, 28, 0.40)' : 'rgba(248, 140, 140, 0.40)',
              border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.60)'}`,
            }}
          >
            Retry
          </button>
          <button
            onClick={dismissBanner}
            className="ml-1 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
            aria-label="Dismiss"
          >
            <svg
              className="w-3.5 h-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  // Generic error / SSE-down fallback
  const classified = hasError
    ? classifyError(chatError)
    : {
        severity: 'warning' as const,
        title: 'Connection Issue',
        message: 'Unable to reach the server. Check your internet connection.',
      };
  const isWarn = classified.severity === 'warning' || sseDown;

  return (
    <div className="fixed top-0 left-0 right-0 z-40 pointer-events-none flex flex-col items-center pt-12 px-4">
      <div
        className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
        style={isWarn ? STYLES.warning : STYLES.error}
      >
        <svg
          className="w-4.5 h-4.5 shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z"
          />
        </svg>
        <span>{classified.message}</span>
        <button
          onClick={dismissBanner}
          className="ml-auto opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
          aria-label="Dismiss"
        >
          <svg
            className="w-3.5 h-3.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default memo(ConnectionBanner);
