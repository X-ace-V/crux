// src/hooks/useLiveAssist.ts
// React adapter on top of LiveAssistClient. Lifts transcript events, hints,
// resolved provider, errors, and cost into component-consumable state.
//
// Adds for B1:
//   - pre-flight key check against the 5 supported providers; blocks start()
//     with NO_KEY if none configured
//   - main-agent provider hint pulled from the existing CoworkContext
//     selectedModel and pushed to the backend
//   - resolved-provider state so the input pill can render the right brand
//     icon (dim if auto-resolved, full if user-picked)
//   - streaming hint state (currentHint + history) and cumulative cost
//   - manualTrigger() and setProviderPref() actions

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveAssistClient, type LiveAssistEvent } from '../lib/liveAssistClient';
import { toUiError, type UiError, type LiveAssistErrorCode } from '../lib/liveAssistErrors';
import { isLiveAssistProvider, type LiveAssistProviderId } from '../lib/liveAssistProviders';
import { ScreenCaptureLoop } from '../lib/screenCaptureLoop';
import { fetchProviders } from '../api/coworkApi';
import {
  saveLiveAssistPrefs,
  fetchLiveAssistPrefs,
  listLiveAssistSessions,
  deleteLiveAssistSession,
  type LiveAssistSessionListing,
} from '../api/liveAssistApi';
import { useCowork } from '../context/CoworkContext';
import type { Message } from '../types/chat';

export type LiveAssistState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'reconnecting' | 'stopped';
export type ResolvedSource = 'user-pref' | 'main-agent-mirror' | 'auto-cheapest' | 'only-key';

export interface ResolvedProviderInfo {
  providerId: LiveAssistProviderId;
  modelId: string;
  source: ResolvedSource;
}

const MAX_LIVE_MESSAGES = 60; // pairs, so ~30 exchanges before we trim

const hasElectron = (): boolean =>
  typeof window !== 'undefined' && !!(window as any).electronAPI?.liveAssist;

export type SttEngine = 'whisper' | 'deepgram';
export type UseDeepgramPref = boolean | undefined;

export interface UseLiveAssistReturn {
  state: LiveAssistState;
  isLive: boolean;
  /** True once we've checked keys at least once. */
  keyCheckDone: boolean;
  /** True if no live-assist provider has a key. Toggling is blocked when true. */
  noKey: boolean;
  /** True if the user has a Deepgram API key configured. */
  hasDeepgramKey: boolean;
  /** STT engine the backend is currently using for transcription. */
  sttEngine: SttEngine | null;
  /** Persisted user preference; undefined = "auto" (use Deepgram if key present). */
  useDeepgramPref: UseDeepgramPref;
  /** Chat-style list of {user transcript, agent hint} message pairs. */
  liveMessages: Message[];
  /** Agent message IDs that included a screen frame in their LLM call. */
  visionMessageIds: ReadonlySet<string>;
  /** True when the screen-capture loop is actively shipping frames to the backend. */
  watchingScreen: boolean;
  /** Latest screen-capture error (typically permission denied), null if all is well. */
  screenError: string | null;
  /** True when audio (voice or system) or a screen frame is being captured *right now*.
   *  Driven by transcript and frame-ack events with a short off-debounce so the
   *  UI can show a continuous "I hear you" signal without flickering between words. */
  isCapturing: boolean;
  /** What's being captured. 'voice' covers mic and system audio; 'frame' is screen. */
  captureKind: 'voice' | 'frame' | null;
  error: UiError | null;
  resolvedProvider: ResolvedProviderInfo | null;
  costUsd: number;

  // Session lifecycle (B4)
  /** ID of the current live session — undefined before session-ready arrives. */
  currentSessionId: string | null;
  /** Title generated post-first-turn. Null until generated. */
  sessionTitle: string | null;
  /** True when the user has muted both mic + system audio capture. */
  audioPaused: boolean;
  /** True when the user has hidden the live response bubble (tab toggle). */
  bubbleHidden: boolean;
  /** Toggle the live bubble visibility (matches normal-mode tab toggle UX). */
  toggleBubbleHidden: () => void;
  /** Active retry status when the LLM dispatch is being re-attempted; null otherwise. */
  retryStatus: { attempt: number; maxAttempts: number } | null;
  /** Start a fresh live session (drops the current if empty). */
  newSession: () => void;
  /** Load a past session and adopt it for further turns. */
  resumeSession: (sessionId: string) => void;
  /** REST: list past live sessions for the search modal. */
  listSessions: () => Promise<LiveAssistSessionListing[]>;
  /** REST: hard delete a past session. */
  deleteSession: (sessionId: string) => Promise<void>;
  /** Send a typed message — bypasses speech detection, dispatches now. */
  sendTypedMessage: (text: string) => void;
  /** Toggle mic+system-audio capture on/off without tearing down the WS. */
  toggleAudioPause: () => void;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  toggle: () => Promise<void>;
  manualTrigger: () => void;
  /**
   * Persist an explicit user pick for live-assist. Pass undefined model to
   * keep the provider's hardcoded default. Pass undefined provider to clear
   * the pref entirely (back to auto-resolve).
   */
  setProviderPref: (providerId?: LiveAssistProviderId, modelId?: string) => Promise<void>;
  /**
   * Persist the Deepgram on/off preference and live-switch the engine if a
   * session is currently running. Pass undefined to revert to auto.
   */
  setUseDeepgram: (value: UseDeepgramPref) => Promise<void>;
  dismissError: () => void;
  /** Pull the latest list of supported provider keys from the backend. */
  refreshKeyAvailability: () => Promise<void>;
}

export const useLiveAssist = (): UseLiveAssistReturn => {
  const [state, setState] = useState<LiveAssistState>('idle');
  const [liveMessages, setLiveMessages] = useState<Message[]>([]);
  const [error, setError] = useState<UiError | null>(null);
  const [resolvedProvider, setResolvedProvider] = useState<ResolvedProviderInfo | null>(null);
  const [costUsd, setCostUsd] = useState(0);
  const [keyCheckDone, setKeyCheckDone] = useState(false);
  const [noKey, setNoKey] = useState(false);
  const [hasDeepgramKey, setHasDeepgramKey] = useState(false);
  const [sttEngine, setSttEngine] = useState<SttEngine | null>(null);
  const [useDeepgramPref, setUseDeepgramPref] = useState<UseDeepgramPref>(undefined);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [audioPaused, setAudioPaused] = useState(false);
  const [bubbleHidden, setBubbleHidden] = useState(false);
  const [retryStatus, setRetryStatus] = useState<{ attempt: number; maxAttempts: number } | null>(null);

  const clientRef = useRef<LiveAssistClient | null>(null);
  // Transcript lines accumulate here between hints. They get folded into ONE
  // user message the moment a hint-start arrives, so the chat looks like
  // a normal back-and-forth: user (combined transcripts) → agent (markdown hint).
  const pendingTranscriptsRef = useRef<{ stream: 'mic' | 'sys'; text: string }[]>([]);
  const currentAssistantIdRef = useRef<string | null>(null);
  const messageCounterRef = useRef(0);

  // Screen capture state — loop runs while live; visionMessageIds remembers
  // which agent messages were generated with a frame attached so the UI can
  // render the 👁 indicator.
  const captureLoopRef = useRef<ScreenCaptureLoop | null>(null);
  const [visionMessageIds, setVisionMessageIds] = useState<Set<string>>(() => new Set());
  const [watchingScreen, setWatchingScreen] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);

  // Capture activity signal — glows the input pill while audio/frames are
  // actually flowing. A single shared off-timer resets on every event so the
  // latest activity wins (e.g. a frame-ack mid-speech keeps the glow on).
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureKind, setCaptureKind] = useState<'voice' | 'frame' | null>(null);
  const captureOffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markCapture = useCallback((kind: 'voice' | 'frame', holdMs: number) => {
    if (captureOffTimerRef.current) clearTimeout(captureOffTimerRef.current);
    setIsCapturing(true);
    setCaptureKind(kind);
    captureOffTimerRef.current = setTimeout(() => {
      setIsCapturing(false);
      setCaptureKind(null);
      captureOffTimerRef.current = null;
    }, holdMs);
  }, []);

  const nextMessageId = useCallback((): string => {
    messageCounterRef.current += 1;
    return `live-${Date.now()}-${messageCounterRef.current}`;
  }, []);

  // We pull the main-agent provider id straight from CoworkContext's selectedModel.
  // It might be null on first paint; we also push updates if it changes mid-session.
  const cowork = useCowork();
  const mainAgentProviderId = cowork.selectedModel?.providerId;

  const refreshKeyAvailability = useCallback(async (): Promise<void> => {
    try {
      const providers = await fetchProviders();
      const hasAny = providers.some((p) => p.hasKey && isLiveAssistProvider(p.id));
      setNoKey(!hasAny);
      setHasDeepgramKey(providers.some((p) => p.id === 'deepgram' && p.hasKey));
    } catch {
      // If we can't reach the backend, don't block — let start() fail naturally.
      setNoKey(false);
    } finally {
      setKeyCheckDone(true);
    }
  }, []);

  const refreshPrefs = useCallback(async (): Promise<void> => {
    try {
      const prefs = await fetchLiveAssistPrefs();
      setUseDeepgramPref(prefs.useDeepgram);
    } catch {
      // Non-fatal — defaults are fine.
    }
  }, []);

  // Initial pre-flight check on mount
  useEffect(() => {
    void refreshKeyAvailability();
    void refreshPrefs();
  }, [refreshKeyAvailability, refreshPrefs]);

  const handleEvent = useCallback((ev: LiveAssistEvent) => {
    switch (ev.type) {
      case 'state':
        setState(ev.state);
        if (ev.state === 'listening') setError(null);
        break;
      case 'transcript': {
        // Buffer the line; we flush it as a user message when the next hint starts.
        pendingTranscriptsRef.current.push({ stream: ev.stream, text: ev.text });
        // Glow the input pill for ~400ms after the latest partial transcript.
        // The debounce is long enough to ride out pauses between words but
        // short enough that the glow goes dark the moment the user stops.
        markCapture('voice', 400);
        break;
      }
      case 'provider-resolved': {
        if (!isLiveAssistProvider(ev.providerId)) return;
        setResolvedProvider({
          providerId: ev.providerId,
          modelId: ev.modelId,
          source: ev.source as ResolvedSource,
        });
        break;
      }
      case 'stt-engine': {
        setSttEngine(ev.engine);
        break;
      }
      case 'hint-start': {
        // Flush any pending transcripts as a single user message. The raw
        // spoken text goes straight into the bubble — no "You:" / "Audio:"
        // prefixes, no emoji badges; the bubble's right-aligned styling
        // already says who spoke.
        const pending = pendingTranscriptsRef.current;
        pendingTranscriptsRef.current = [];
        const additions: Message[] = [];
        if (pending.length > 0) {
          const userText = pending.map((t) => t.text).join('\n');
          additions.push({ role: 'user', content: userText, messageId: nextMessageId() });
        }
        // Spawn the streaming agent message.
        const assistantId = nextMessageId();
        currentAssistantIdRef.current = assistantId;
        additions.push({
          role: 'agent',
          content: '',
          messageId: assistantId,
          isStreaming: true,
        });
        // If the dispatcher attached a screen frame, mark this agent message
        // so the UI can render the 👁 "saw screen" badge.
        if (ev.usedFrame) {
          setVisionMessageIds((prev) => {
            const next = new Set(prev);
            next.add(assistantId);
            return next;
          });
        }
        setLiveMessages((prev) => {
          const next = [...prev, ...additions];
          return next.length > MAX_LIVE_MESSAGES
            ? next.slice(next.length - MAX_LIVE_MESSAGES)
            : next;
        });
        break;
      }
      case 'frame-ack': {
        // Backend confirmed it received and cached the frame. We could surface
        // ageMs to the UI but for now this just unblocks the watching state.
        if (!watchingScreen) setWatchingScreen(true);
        // Frames are 1fps — per-ack pulses would strobe. Hold the glow on for
        // 1.5s past each ack so continuous capture reads as a steady state.
        markCapture('frame', 1500);
        break;
      }
      case 'session-ready': {
        setCurrentSessionId(ev.sessionId);
        setSessionTitle(ev.title);
        // Replay prior history into liveMessages so resume shows the chat.
        // Each backend message becomes a Message — same shape as live turns.
        const replay: Message[] = ev.messages.map((m) => ({
          messageId: m.id,
          role: m.role,
          content: m.content,
        }));
        // On resume there's history; on new session this is empty.
        setLiveMessages(replay);
        // Drop any in-progress local state from the previous session.
        pendingTranscriptsRef.current = [];
        currentAssistantIdRef.current = null;
        setVisionMessageIds(new Set());
        setCostUsd(0);
        break;
      }
      case 'title-update': {
        if (ev.sessionId === currentSessionId) setSessionTitle(ev.title);
        break;
      }
      case 'audio-paused': {
        setAudioPaused(ev.paused);
        break;
      }
      case 'retrying': {
        setRetryStatus({ attempt: ev.attempt, maxAttempts: ev.maxAttempts });
        break;
      }
      case 'hint-token': {
        const id = currentAssistantIdRef.current;
        if (!id) return;
        // First token = retry succeeded (or never needed retry). Clear the banner.
        setRetryStatus(null);
        setLiveMessages((prev) => prev.map((m) =>
          m.messageId === id ? { ...m, content: (m.content || '') + ev.text } : m,
        ));
        break;
      }
      case 'hint-end': {
        const id = currentAssistantIdRef.current;
        currentAssistantIdRef.current = null;
        if (!id) return;
        // Remove empty agent messages (suppressed hints) so the UI doesn't
        // show a blank bubble. Any non-empty content marks streaming complete.
        setLiveMessages((prev) => {
          const target = prev.find((m) => m.messageId === id);
          if (!target) return prev;
          if (!target.content || target.content.trim().length === 0) {
            return prev.filter((m) => m.messageId !== id);
          }
          return prev.map((m) => (m.messageId === id ? { ...m, isStreaming: false } : m));
        });
        // Cost is sent separately via 'cost'; ev.usd is per-hint and aggregated server-side.
        void ev;
        break;
      }
      case 'cost':
        setCostUsd(ev.usdSession);
        break;
      case 'error': {
        const ui = toUiError(ev.code as LiveAssistErrorCode, ev.message, ev.providerId);
        setError(ui);
        // Clear the retry banner — either retries exhausted (this error IS
        // the result) or this is an unrelated error and we don't want a
        // stale "Reconnecting…" banner sticking around.
        setRetryStatus(null);
        // If the backend tells us NO_KEY mid-session, also flip the pre-flight
        // flag so the toggle blocks future starts until a key is added.
        if (ev.code === 'NO_KEY') setNoKey(true);
        break;
      }
    }
  }, []);

  const start = useCallback(async (): Promise<void> => {
    if (clientRef.current) return;

    // Pre-flight check: block before doing anything if no supported key.
    await refreshKeyAvailability();
    // Note: noKey state may not be updated synchronously; check from the
    // freshly-fetched providers via a re-read.
    const providers = await fetchProviders().catch(() => []);
    const hasAny = providers.some((p) => p.hasKey && isLiveAssistProvider(p.id));
    if (!hasAny) {
      setNoKey(true);
      setError(toUiError('NO_KEY', 'No API key configured for any Live Assist provider.'));
      return;
    }
    setNoKey(false);

    if (!hasElectron()) {
      setError(toUiError('INTERNAL', 'Live Assist only runs inside the desktop app.'));
      return;
    }

    setError(null);
    setState('connecting');

    const startRes = await (window as any).electronAPI.liveAssist.start();
    if (!startRes?.ok) {
      setError(toUiError('BACKEND_UNREACHABLE', startRes?.error || 'Backend not ready.'));
      setState('idle');
      return;
    }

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
      mainAgentProviderId,
    });

    // Bring up the 1 fps screen-capture loop. Frames only ship when their
    // perceptual hash changes meaningfully. Backend caches one frame and
    // attaches it to LLM calls when the turn references the screen.
    if (hasElectron()) {
      try {
        const loop = new ScreenCaptureLoop({
          captureFrame: () => (window as any).electronAPI.liveAssist.captureFrame(),
          sendFrame: (payload) => clientRef.current?.sendFrame(payload),
          onError: (err) => {
            const msg = err?.message || String(err);
            setScreenError(msg);
            // Permission denied is the most common hard-fail on macOS.
            if (/permission|denied/i.test(msg)) {
              setError(toUiError('SCREEN_PERM_REVOKED', msg));
            }
          },
        });
        captureLoopRef.current = loop;
        loop.start();
        setScreenError(null);
      } catch (err: any) {
        setScreenError(err?.message || 'Screen capture unavailable');
      }
    }
  }, [handleEvent, mainAgentProviderId, refreshKeyAvailability, watchingScreen]);

  const stop = useCallback(async (): Promise<void> => {
    const c = clientRef.current;
    clientRef.current = null;
    if (c) await c.stop();
    try { captureLoopRef.current?.stop(); } catch { /* ignore */ }
    captureLoopRef.current = null;
    try {
      if (hasElectron()) await (window as any).electronAPI.liveAssist.stop();
    } catch { /* ignore */ }
    pendingTranscriptsRef.current = [];
    currentAssistantIdRef.current = null;
    setLiveMessages([]);
    setVisionMessageIds(new Set());
    setWatchingScreen(false);
    setScreenError(null);
    if (captureOffTimerRef.current) {
      clearTimeout(captureOffTimerRef.current);
      captureOffTimerRef.current = null;
    }
    setIsCapturing(false);
    setCaptureKind(null);
    setResolvedProvider(null);
    setSttEngine(null);
    setCostUsd(0);
    setCurrentSessionId(null);
    setSessionTitle(null);
    setAudioPaused(false);
    setBubbleHidden(false);
    setRetryStatus(null);
    setState('idle');
  }, []);

  const toggle = useCallback(async (): Promise<void> => {
    if (clientRef.current) await stop();
    else await start();
  }, [start, stop]);

  const manualTrigger = useCallback((): void => {
    clientRef.current?.manualTrigger();
  }, []);

  const setProviderPref = useCallback(async (
    providerId?: LiveAssistProviderId,
    modelId?: string,
  ): Promise<void> => {
    try {
      if (!providerId) {
        // Clearing the LLM provider pref shouldn't wipe useDeepgram — re-save
        // it so the merge on the server keeps it intact.
        await saveLiveAssistPrefs({ explicitProvider: undefined, explicitModel: undefined });
      } else {
        await saveLiveAssistPrefs({ explicitProvider: providerId, explicitModel: modelId });
      }
      clientRef.current?.refreshResolved();
    } catch (err: any) {
      setError(toUiError('INTERNAL', err?.message || 'Could not save model preference.'));
    }
  }, []);

  const setUseDeepgram = useCallback(async (value: UseDeepgramPref): Promise<void> => {
    try {
      // null tells the server to clear the field (revert to "auto").
      await saveLiveAssistPrefs({ useDeepgram: value === undefined ? null : value });
      setUseDeepgramPref(value);
      // Live-switch any running session. Backend will emit a new stt-engine
      // message once it's swapped, which updates sttEngine state.
      clientRef.current?.refreshResolved();
    } catch (err: any) {
      setError(toUiError('INTERNAL', err?.message || 'Could not save STT preference.'));
    }
  }, []);

  // ── Session lifecycle (B4) ──

  const newSession = useCallback((): void => {
    clientRef.current?.newSession();
  }, []);

  const resumeSession = useCallback((sessionId: string): void => {
    clientRef.current?.resumeSession(sessionId);
  }, []);

  const listSessions = useCallback(async (): Promise<LiveAssistSessionListing[]> => {
    try {
      return await listLiveAssistSessions();
    } catch (err: any) {
      setError(toUiError('INTERNAL', err?.message || 'Could not load past sessions.'));
      return [];
    }
  }, []);

  const deleteSession = useCallback(async (sessionId: string): Promise<void> => {
    try {
      await deleteLiveAssistSession(sessionId);
    } catch (err: any) {
      setError(toUiError('INTERNAL', err?.message || 'Could not delete that session.'));
    }
  }, []);

  const sendTypedMessage = useCallback((text: string): void => {
    const trimmed = text.trim();
    if (!trimmed) return;
    clientRef.current?.sendTextInput(trimmed);
    // Also stage it locally as a pending transcript so the user message
    // bubble lights up immediately (the backend will dispatch and the
    // hint-start flushes it into a real message right after).
    pendingTranscriptsRef.current.push({ stream: 'mic', text: trimmed });
  }, []);

  const toggleAudioPause = useCallback((): void => {
    const next = !audioPaused;
    // Optimistically flip locally so the icon updates instantly; backend
    // confirms via the audio-paused event.
    setAudioPaused(next);
    clientRef.current?.setAudioPaused(next);
  }, [audioPaused]);

  const toggleBubbleHidden = useCallback((): void => {
    setBubbleHidden((prev) => !prev);
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  // Push main-agent provider changes to a running session
  useEffect(() => {
    clientRef.current?.setMainAgentProvider(mainAgentProviderId);
  }, [mainAgentProviderId]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { void stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isLive = useMemo(
    () => state === 'listening' || state === 'connecting' || state === 'reconnecting' || state === 'thinking',
    [state],
  );

  return {
    state, isLive, keyCheckDone, noKey, hasDeepgramKey, sttEngine, useDeepgramPref,
    liveMessages, visionMessageIds, watchingScreen, screenError,
    isCapturing, captureKind,
    error, resolvedProvider, costUsd,
    currentSessionId, sessionTitle, audioPaused, bubbleHidden,
    retryStatus,
    start, stop, toggle, manualTrigger, setProviderPref, setUseDeepgram,
    newSession, resumeSession, listSessions, deleteSession,
    sendTypedMessage, toggleAudioPause, toggleBubbleHidden,
    dismissError, refreshKeyAvailability,
  };
};
