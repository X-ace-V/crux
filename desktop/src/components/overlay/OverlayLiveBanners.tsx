// components/overlay/OverlayLiveBanners.tsx
// Voice-pipeline status banners: reconnect/retry progress, the "Marking your
// screen" indicator, and Live Assist errors. The conversation itself renders
// in OverlayResponseBox (one merged thread) — this component only carries the
// transient signals that used to live on the dedicated live bubble.

import { memo, useEffect, useState } from 'react';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import FadeClip from '../common/FadeClip';
import { setPendingOverlaySettings } from '../../lib/pendingOverlaySettings';
import PlusWhite from '../../assets/plus-white.svg';

const OverlayLiveBanners = () => {
  const { error, retryStatus, isMarkingScreen, dismissError } = useLiveAssistContext();
  const [retryDismissed, setRetryDismissed] = useState(false);

  // Reset the retry-banner dismissal once the dispatcher recovers, so a fresh
  // retry storm later in the session still surfaces.
  useEffect(() => {
    if (!retryStatus) setRetryDismissed(false);
  }, [retryStatus]);

  if (!error && !retryStatus && !isMarkingScreen) return null;

  const handleErrorAction = () => {
    if (!error?.action) return;
    switch (error.action.kind) {
      case 'open-settings':
        // Hand off the target tab to the main window via localStorage, then
        // ask the main process to disable overlay mode — AppShell consumes
        // the flag on overlay-mode-changed and opens the Keys settings tab
        // where API keys (incl. Deepgram) are configured.
        setPendingOverlaySettings('keys');
        window.electronAPI?.setOverlayMode?.(false);
        dismissError();
        break;
      case 'restart-app':
        window.electronAPI?.relaunchApp?.();
        break;
      case 'retry':
      case 'dismiss':
      case 'open-system-permissions':
        dismissError();
        break;
    }
  };

  return (
    <div data-overlay-interactive className="pointer-events-auto font-family-satoshi flex flex-col items-center gap-2">
      {/* Retry banner — surfaces while the dispatcher is mid-retry-loop so the
          user knows the silence isn't a hang. Replaced by a real error toast
          if all attempts exhaust, or vanishes silently when a token streams. */}
      {retryStatus && !error && !retryDismissed && (
        <div
          className="flex items-center gap-2 px-3 py-2 text-sm font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150"
          style={{
            backgroundColor: 'rgba(120, 53, 15, 0.50)',
            border: '1px solid rgba(180, 83, 9, 0.60)',
            borderRadius: 10,
            color: '#fcd34d',
          }}
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
          <FadeClip as="div" className="flex-1 min-w-0">
            Reconnecting… (attempt {retryStatus.attempt}/{retryStatus.maxAttempts})
          </FadeClip>
          <button
            onClick={() => setRetryDismissed(true)}
            className="shrink-0 w-6 h-6 flex items-center justify-center rounded-full opacity-70 hover:opacity-100 hover:bg-white/10 transition-all cursor-pointer"
            title="Dismiss"
            aria-label="Dismiss"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* Marking indicator — fills the perceptual gap between the (fast)
          text answer and the on-screen marks landing: the assistant is
          "looking at" the screen to place them. Vanishes the moment the
          marks render. */}
      {isMarkingScreen && !error && (
        <div
          className="flex items-center gap-2 px-3 py-2 text-sm font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150"
          style={{
            backgroundColor: 'rgba(30, 58, 138, 0.50)',
            border: '1px solid rgba(59, 130, 246, 0.55)',
            borderRadius: 10,
            color: '#93c5fd',
          }}
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse shrink-0" />
          <FadeClip as="div" className="flex-1 min-w-0">Marking your screen</FadeClip>
        </div>
      )}

      {error && (() => {
        // Match the desktop ApiKeyToast/WorkspaceToast palette so users see
        // the same severity colors everywhere. One-line layout by default;
        // we only break to a second line when the body is genuinely useful
        // and the title alone wouldn't tell the user what to do.
        const palette = error.severity === 'error'
          ? { bg: 'rgba(127, 29, 29, 0.50)', border: 'rgba(185, 28, 28, 0.60)', text: '#fca5a5' }
          : error.severity === 'warning'
            ? { bg: 'rgba(120, 53, 15, 0.50)', border: 'rgba(180, 83, 9, 0.60)', text: '#fcd34d' }
            : { bg: 'rgba(30, 58, 138, 0.45)', border: 'rgba(59, 130, 246, 0.55)', text: '#bfdbfe' };
        // Compose the visible message into one line. Body collapses into the
        // title unless it's so important we let it wrap.
        const oneLiner = error.body && error.body.length + error.title.length < 110
          ? `${error.title}: ${error.body}`
          : error.title;
        const showBodyOnSecondLine = !!error.body && (error.body.length + error.title.length >= 110);
        return (
          <div
            className="flex items-center gap-2 px-3 py-2 text-sm font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150"
            style={{
              backgroundColor: palette.bg,
              border: `1px solid ${palette.border}`,
              borderRadius: 10,
              color: palette.text,
            }}
          >
            <div className="flex-1 min-w-0">
              <FadeClip as="div">{oneLiner}</FadeClip>
              {showBodyOnSecondLine && (
                <div className="text-xs opacity-85 mt-0.5">{error.body}</div>
              )}
            </div>
            {error.action && (
              <button
                onClick={handleErrorAction}
                className="shrink-0 text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 transition-colors text-white"
              >
                {error.action.label}
              </button>
            )}
            <button
              onClick={dismissError}
              className="shrink-0 w-6 h-6 flex items-center justify-center rounded-full opacity-70 hover:opacity-100 hover:bg-white/10 transition-all cursor-pointer"
              title="Dismiss"
              aria-label="Dismiss"
            >
              <img
                src={PlusWhite}
                alt=""
                className="w-3.5 h-3.5 rotate-45"
                style={{ filter: 'brightness(1.2)' }}
              />
            </button>
          </div>
        );
      })()}
    </div>
  );
};

export default memo(OverlayLiveBanners);
