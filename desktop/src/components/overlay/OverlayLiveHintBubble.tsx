// components/overlay/OverlayLiveHintBubble.tsx
// Milestone A: shows the live transcript stream with speaker labels so we can
// verify the end-to-end pipeline (audio capture → backend → VAD → Whisper)
// is working. Milestone B will replace this with streaming LLM hints.
//
// Rendering rules:
//   - Only mounts when live-assist is active OR there's an error to show
//   - Pinned to top-center of the viewport (below the overlay input pill)
//   - Error banner takes precedence over transcript
//   - User-interactive (click-through is disabled on this surface)

import { memo, useEffect, useRef, useState } from 'react';
import { useLiveAssistContext } from '../../context/LiveAssistContext';

const LABEL: Record<'mic' | 'sys', string> = { mic: 'You', sys: 'Them' };

const MAX_VISIBLE_LINES = 6;

const OverlayLiveHintBubble = () => {
  const { isLive, state, transcripts, error, dismissError, stop } = useLiveAssistContext();
  const [hover, setHover] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll the transcript list when a new line arrives
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [transcripts.length]);

  if (!isLive && !error) return null;

  const visibleLines = transcripts.slice(-MAX_VISIBLE_LINES);

  const handleActionClick = () => {
    if (!error?.action) return;
    switch (error.action.kind) {
      case 'retry':
        dismissError();
        break;
      case 'dismiss':
        dismissError();
        break;
      case 'open-settings':
        // TODO(Milestone B): route to Settings → Providers. For now we just
        // surface the intent via a custom event the desktop side can pick up.
        window.dispatchEvent(new CustomEvent('crux-open-settings', { detail: { section: 'providers' } }));
        dismissError();
        break;
      case 'open-system-permissions':
        // Best effort — platform-specific deep link isn't wired yet.
        dismissError();
        break;
    }
  };

  return (
    <div
      data-overlay-interactive
      className="pointer-events-auto fixed left-1/2 -translate-x-1/2 top-16 z-[10000] w-[520px] max-w-[calc(100vw-32px)]"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {error && (
        <div className={`
          mb-2 rounded-xl border px-3 py-2 text-sm
          ${error.severity === 'error'
            ? 'bg-red-900/85 border-red-500/40 text-white'
            : error.severity === 'warning'
              ? 'bg-amber-900/85 border-amber-500/40 text-white'
              : 'bg-neutral-900/85 border-white/15 text-white'}
          backdrop-blur-3xl backdrop-saturate-150 shadow-xl
        `}>
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <div className="font-medium truncate">{error.title}</div>
              {error.body && <div className="text-xs opacity-80 mt-0.5">{error.body}</div>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {error.action && (
                <button
                  onClick={handleActionClick}
                  className="text-xs px-2 py-1 rounded-md bg-white/15 hover:bg-white/25 transition-colors"
                >
                  {error.action.label}
                </button>
              )}
              <button
                onClick={dismissError}
                className="text-xs px-1.5 py-1 rounded-md hover:bg-white/15 transition-colors"
                title="Dismiss"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      )}

      {isLive && visibleLines.length > 0 && (
        <div className="rounded-xl bg-neutral-900/85 backdrop-blur-3xl backdrop-saturate-150 border border-white/15 shadow-xl overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10">
            <div className="flex items-center gap-2">
              <span className={`w-1.5 h-1.5 rounded-full ${
                state === 'listening' ? 'bg-red-500 animate-pulse'
                  : state === 'reconnecting' ? 'bg-yellow-400 animate-pulse'
                  : 'bg-blue-500'
              }`} />
              <span className="text-xs text-white/70 tracking-wide">
                {state === 'listening' ? 'Listening' : state === 'reconnecting' ? 'Reconnecting' : state}
              </span>
            </div>
            {hover && (
              <button
                onClick={stop}
                className="text-xs text-white/60 hover:text-white px-2 py-0.5 rounded-md hover:bg-white/10"
              >
                Stop
              </button>
            )}
          </div>
          <div className="max-h-48 overflow-y-auto px-3 py-2 space-y-1 text-sm text-white">
            {visibleLines.map((line) => (
              <div key={line.id} className="flex gap-2">
                <span className={`shrink-0 text-xs font-medium pt-0.5 w-10 ${
                  line.stream === 'mic' ? 'text-blue-300' : 'text-green-300'
                }`}>
                  {LABEL[line.stream]}
                </span>
                <span className="flex-1">{line.text}</span>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        </div>
      )}

      {isLive && visibleLines.length === 0 && (
        <div className="rounded-xl bg-neutral-900/70 backdrop-blur-3xl border border-white/10 px-3 py-2 text-xs text-white/60">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse mr-2 align-middle" />
          Listening… start talking or playing audio to see the transcript.
        </div>
      )}
    </div>
  );
};

export default memo(OverlayLiveHintBubble);
