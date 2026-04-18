// src/hooks/useLiveAssist.ts
// React adapter on top of LiveAssistClient. Lifts transcript events, state,
// and errors into component-consumable state. Exposes start/stop actions.

import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveAssistClient, type LiveAssistEvent } from '../lib/liveAssistClient';
import { toUiError, type UiError, type LiveAssistErrorCode } from '../lib/liveAssistErrors';

export type LiveAssistState = 'idle' | 'connecting' | 'listening' | 'reconnecting' | 'stopped';

export interface TranscriptLine {
  id: string;
  stream: 'mic' | 'sys';
  text: string;
  durationMs: number;
  endedAt: number;
}

const MAX_TRANSCRIPT_LINES = 120;

const hasElectron = (): boolean =>
  typeof window !== 'undefined' && !!(window as any).electronAPI?.liveAssist;

export interface UseLiveAssistReturn {
  state: LiveAssistState;
  isLive: boolean;
  transcripts: TranscriptLine[];
  error: UiError | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  toggle: () => Promise<void>;
  dismissError: () => void;
}

export const useLiveAssist = (): UseLiveAssistReturn => {
  const [state, setState] = useState<LiveAssistState>('idle');
  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([]);
  const [error, setError] = useState<UiError | null>(null);
  const clientRef = useRef<LiveAssistClient | null>(null);
  // Keep a counter ref for stable transcript IDs — avoids re-render-time Math.random
  const counterRef = useRef(0);

  const handleEvent = useCallback((ev: LiveAssistEvent) => {
    switch (ev.type) {
      case 'state':
        setState(ev.state);
        if (ev.state === 'listening') setError(null);
        break;
      case 'transcript': {
        counterRef.current += 1;
        const line: TranscriptLine = {
          id: `${ev.endedAt}-${counterRef.current}`,
          stream: ev.stream,
          text: ev.text,
          durationMs: ev.durationMs,
          endedAt: ev.endedAt,
        };
        setTranscripts((prev) => {
          const next = [...prev, line];
          return next.length > MAX_TRANSCRIPT_LINES
            ? next.slice(next.length - MAX_TRANSCRIPT_LINES)
            : next;
        });
        break;
      }
      case 'error': {
        const ui = toUiError(ev.code as LiveAssistErrorCode, ev.message, ev.providerId);
        setError(ui);
        // Terminal errors stop the session; the client also emits 'state: stopped'
        // on its own teardown path, so we don't need to chain here.
        break;
      }
    }
  }, []);

  const start = useCallback(async (): Promise<void> => {
    if (clientRef.current) return;
    if (!hasElectron()) {
      setError(toUiError('INTERNAL', 'Live Assist only runs inside the desktop app.'));
      return;
    }

    setError(null);
    setState('connecting');

    // Ask Electron main to init loopback + give us the WS URL + platform info
    const startRes = await (window as any).electronAPI.liveAssist.start();
    if (!startRes?.ok) {
      setError(toUiError('BACKEND_UNREACHABLE', startRes?.error || 'Backend not ready.'));
      setState('idle');
      return;
    }

    // JWT: bootstrap token on the backend covers auth, but we still pass the
    // renderer-side JWT if available (harmless if ignored by the server).
    let token = '';
    try {
      const j = (window as any).electronAPI?.getJwt ? await (window as any).electronAPI.getJwt() : null;
      if (typeof j === 'string') token = j;
    } catch { /* ignore */ }

    const client = new LiveAssistClient(handleEvent);
    clientRef.current = client;
    await client.start({
      wsUrl: startRes.wsUrl,
      token,
      captureSystemAudio: Boolean(startRes.hasLoopback),
    });
  }, [handleEvent]);

  const stop = useCallback(async (): Promise<void> => {
    const c = clientRef.current;
    clientRef.current = null;
    if (c) await c.stop();
    try {
      if (hasElectron()) await (window as any).electronAPI.liveAssist.stop();
    } catch { /* ignore */ }
    setState('idle');
  }, []);

  const toggle = useCallback(async (): Promise<void> => {
    if (clientRef.current) await stop();
    else await start();
  }, [start, stop]);

  const dismissError = useCallback(() => setError(null), []);

  // Cleanup on unmount — never leave a session running with no UI attached
  useEffect(() => {
    return () => { void stop(); };
    // stop is stable (useCallback [])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isLive = state === 'listening' || state === 'connecting' || state === 'reconnecting';

  return { state, isLive, transcripts, error, start, stop, toggle, dismissError };
};
