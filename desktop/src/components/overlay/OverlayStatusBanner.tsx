// components/overlay/OverlayStatusBanner.tsx
// The overlay's single, shared status surface. The overlay has no chat/welcome
// page to render workspace messages, so every transient message — folder-connect
// errors, missing-key warnings, connect/disconnect status — funnels here, in the
// same cluster spot and frosted style as the Live Assist "Marking your screen"
// indicator. One predictable place to look, with severity-driven colors.
//
// The unified message is derived in WorkspaceContext (overlayMessage); this
// component is purely presentational + a dismiss affordance.

import { memo } from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import type { OverlayMessage } from '../../context/workspacecontextutils/workspaceTypes';

// Same palette the Live Assist error banner uses, so severities read identically
// across the overlay.
const PALETTE: Record<OverlayMessage['severity'], { bg: string; border: string; text: string }> = {
  error:    { bg: 'rgba(127, 29, 29, 0.50)', border: 'rgba(185, 28, 28, 0.60)', text: '#fca5a5' },
  success:  { bg: 'rgba(6, 78, 59, 0.50)',   border: 'rgba(16, 185, 129, 0.55)', text: '#6ee7b7' },
  progress: { bg: 'rgba(30, 58, 138, 0.45)', border: 'rgba(59, 130, 246, 0.55)', text: '#bfdbfe' },
  info:     { bg: 'rgba(30, 58, 138, 0.45)', border: 'rgba(59, 130, 246, 0.55)', text: '#bfdbfe' },
};

const OverlayStatusBanner = () => {
  const { overlayMessage, dismissOverlayMessage } = useWorkspace();
  if (!overlayMessage) return null;

  const p = PALETTE[overlayMessage.severity];
  return (
    <div
      data-overlay-interactive
      className="pointer-events-auto w-fit max-w-140 flex items-start gap-2 px-3 py-2 text-sm font-family-satoshi font-medium shadow-xl backdrop-blur-3xl backdrop-saturate-150 animate-fade-in"
      style={{ backgroundColor: p.bg, border: `1px solid ${p.border}`, borderRadius: 10, color: p.text }}
    >
      {overlayMessage.severity === 'progress' && (
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse shrink-0 mt-2" />
      )}
      {/* Wrapped + scrollable, never clipped: provider errors carry the fix
          (e.g. "can only afford 27329 tokens ... add credits at <url>"). */}
      <div className="flex-1 min-w-0 max-h-40 overflow-y-auto whitespace-pre-wrap break-words select-text">{overlayMessage.text}</div>
      <button
        onClick={dismissOverlayMessage}
        className="shrink-0 w-5 h-5 flex items-center justify-center rounded-full opacity-70 hover:opacity-100 hover:bg-white/10 transition-all cursor-pointer"
        title="Dismiss"
        aria-label="Dismiss"
      >
        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

export default memo(OverlayStatusBanner);
