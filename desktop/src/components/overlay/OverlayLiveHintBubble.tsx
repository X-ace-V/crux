// components/overlay/OverlayLiveHintBubble.tsx
// Live-Assist response box. Same chat-style rendering as OverlayResponseBox
// (uses OverlayMessageBubble + MarkdownRenderer), so a turn looks like a
// normal back-and-forth: the spoken transcript appears as the user message,
// the LLM hint streams in as the agent message with full markdown support.
//
// Header carries the live-mode metadata: status dot, active provider icon
// + model name, STT engine badge, session cost, stop button.

import { memo, useEffect, useRef, useState } from 'react';
import { useLiveAssistContext } from '../../context/LiveAssistContext';
import { useDraggable } from '../../hooks/useDraggable';
import { PROVIDER_NAMES } from '../../lib/liveAssistProviders';
import OverlayMessageBubble from './OverlayMessageBubble';
import OpenAIWhite from '../../assets/openai-white.svg';
import Claude from '../../assets/claude.svg';
import Gemini from '../../assets/gemini.svg';
import GrokWhite from '../../assets/grok-white.svg';
import OpenRouterWhite from '../../assets/openrouter-white.svg';

const BOX_WIDTH = 560;
const initialBoxPosition = (): { x: number; y: number } => {
  const x = typeof window !== 'undefined'
    ? Math.max(8, Math.round((window.innerWidth - BOX_WIDTH) / 2))
    : 100;
  return { x, y: 96 };
};

const PROVIDER_ICON: Record<string, string> = {
  openai: OpenAIWhite,
  anthropic: Claude,
  google: Gemini,
  xai: GrokWhite,
  openrouter: OpenRouterWhite,
};

const formatModel = (modelId: string): string => {
  const last = modelId.includes('/') ? modelId.split('/').pop()! : modelId;
  return last.length > 28 ? last.slice(0, 26) + '…' : last;
};

const formatUsd = (usd: number): string => {
  if (usd === 0) return '$0.00';
  if (usd < 0.001) return '<$0.001';
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
};

const OverlayLiveHintBubble = () => {
  const {
    isLive,
    state,
    liveMessages,
    visionMessageIds,
    watchingScreen,
    error,
    resolvedProvider,
    costUsd,
    sttEngine,
    bubbleHidden,
    dismissError,
    stop,
  } = useLiveAssistContext();
  const [hover, setHover] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { position, onMouseDown, elementRef } = useDraggable({
    initialPosition: initialBoxPosition(),
    padding: 8,
  });

  // Auto-scroll to the newest message (and as tokens stream in).
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [liveMessages]);

  if (!isLive && !error) return null;
  // User toggled the bubble off via the tab icon — keep listening, just hide
  // the panel. Errors still surface so the user knows if something broke.
  if (bubbleHidden && !error) return null;

  const providerIcon = resolvedProvider ? PROVIDER_ICON[resolvedProvider.providerId] : null;
  const providerName = resolvedProvider ? PROVIDER_NAMES[resolvedProvider.providerId] : 'No provider';
  const providerDim = resolvedProvider ? resolvedProvider.source !== 'user-pref' : true;

  const handleErrorAction = () => {
    if (!error?.action) return;
    switch (error.action.kind) {
      case 'open-settings':
        window.dispatchEvent(new CustomEvent('crux-open-settings', { detail: { section: 'providers' } }));
        dismissError();
        break;
      case 'retry':
      case 'dismiss':
      case 'open-system-permissions':
        dismissError();
        break;
    }
  };

  return (
    <div
      ref={elementRef}
      data-overlay-interactive
      className="pointer-events-auto fixed z-[10000] cursor-grab active:cursor-grabbing font-family-satoshi"
      style={{ left: position.x, top: position.y, width: BOX_WIDTH, maxWidth: 'calc(100vw - 32px)' }}
      onMouseDown={onMouseDown}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {error && (
        <div className={`
          mb-2 rounded-xl border px-3 py-2 text-sm shadow-xl
          ${error.severity === 'error'
            ? 'bg-red-900/85 border-red-500/40 text-white'
            : error.severity === 'warning'
              ? 'bg-amber-900/85 border-amber-500/40 text-white'
              : 'bg-neutral-900/85 border-white/15 text-white'}
          backdrop-blur-3xl backdrop-saturate-150
        `}>
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <div className="font-medium truncate">{error.title}</div>
              {error.body && <div className="text-xs opacity-80 mt-0.5">{error.body}</div>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {error.action && (
                <button
                  onClick={handleErrorAction}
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

      {isLive && (
        <div className="rounded-2xl bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150 border border-white/15 shadow-2xl overflow-hidden flex flex-col">
          {/* Header: status • provider icon + model • STT badge • cost • stop */}
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                state === 'thinking' ? 'bg-blue-500 animate-pulse'
                  : state === 'reconnecting' ? 'bg-yellow-400 animate-pulse'
                  : state === 'listening' ? 'bg-red-500 animate-pulse' : 'bg-white/40'
              }`} />
              <span className="text-xs text-white/70 tracking-wide shrink-0">
                {state === 'thinking' ? 'Thinking' : state === 'reconnecting' ? 'Reconnecting' : 'Listening'}
              </span>
              {providerIcon && (
                <>
                  <span className="text-white/30 text-xs">•</span>
                  <img
                    src={providerIcon}
                    alt={providerName}
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ opacity: providerDim ? 0.5 : 1 }}
                    title={`${providerName}${providerDim ? ' (auto)' : ' (chosen)'}`}
                  />
                  {resolvedProvider && (
                    <span className="text-xs text-white/60 truncate" title={resolvedProvider.modelId}>
                      {formatModel(resolvedProvider.modelId)}
                    </span>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {sttEngine && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full tracking-wide ${
                    sttEngine === 'deepgram'
                      ? 'bg-blue-500/20 text-blue-200'
                      : 'bg-white/10 text-white/50'
                  }`}
                  title={`Speech engine: ${sttEngine === 'deepgram' ? 'Deepgram (cloud)' : 'Whisper (local)'}`}
                >
                  🎙 {sttEngine === 'deepgram' ? 'Deepgram' : 'Whisper'}
                </span>
              )}
              {watchingScreen && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-500/20 text-purple-200 tracking-wide"
                  title="Live Assist is watching your screen — frames are sent to the model only when you ask about what's on screen."
                >
                  👁 Watching
                </span>
              )}
              <span className="text-[10px] text-white/40 tabular-nums" title="Cost this session">
                {formatUsd(costUsd)}
              </span>
              {hover && (
                <button
                  onClick={stop}
                  className="text-xs text-white/60 hover:text-white px-2 py-0.5 rounded-md hover:bg-white/10"
                >
                  Stop
                </button>
              )}
            </div>
          </div>

          {/* Chat-style message list — uses the same OverlayMessageBubble as the
              normal agent chat so user messages appear right-aligned and agent
              responses get full markdown rendering. */}
          <div
            ref={scrollRef}
            className="overflow-y-auto px-3 py-2 custom-scrollbar"
            style={{ maxHeight: 420, minHeight: 80 }}
          >
            {liveMessages.length === 0 ? (
              <div className="py-3 text-xs text-white/50 italic flex items-center gap-2">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                Listening… start talking or playing audio. Hints will stream in here.
              </div>
            ) : (
              liveMessages.map((msg) => (
                <div key={msg.messageId} className="relative">
                  {msg.role === 'agent' && msg.messageId && visionMessageIds.has(msg.messageId) && (
                    <div className="text-[10px] text-purple-300/80 mb-0.5 flex items-center gap-1">
                      <span>👁</span>
                      <span>used your screen to answer</span>
                    </div>
                  )}
                  <OverlayMessageBubble message={msg} />
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default memo(OverlayLiveHintBubble);
