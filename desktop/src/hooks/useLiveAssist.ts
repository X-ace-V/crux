// src/hooks/useLiveAssist.ts
// React adapter on top of LiveAssistClient. Lifts transcript events, hints,
// resolved provider, errors, and cost into component-consumable state.
//
// Adds for B1:
//   - pre-flight key check against the 5 supported providers; blocks start()
//     with NO_KEY if none configured
//   - main-agent provider hint pulled from the existing WorkspaceContext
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
import { compositeAnnotations, type AnnotationsPayload } from '../lib/annotationRender';
import { TtsPlayer } from '../lib/ttsPlayer';
import { DEFAULT_TTS_VOICE, isKnownTtsVoice } from '../lib/ttsVoices';
import { fetchProviders } from '../api/workspaceApi';
import { getLocalToken } from '../api/axiosClient';
import { extractErrorMessage } from '../utils/errors';
import {
  saveLiveAssistPrefs,
  clearLiveAssistPrefs,
  listLiveAssistSessions,
  deleteLiveAssistSession,
  saveLiveAssistSessionPersona,
  type LiveAssistSessionListing,
} from '../api/liveAssistApi';
import { useWorkspace } from '../context/WorkspaceContext';
import { getItem as getUserStorage, setItem as setUserStorage } from '../utils/userStorage';
import type { Message } from '../types/chat';

const CURSOR_LOCK_STORAGE_KEY = 'la_cursor_locked';
const TTS_STORAGE_KEY = 'la_tts_enabled';
const TTS_VOICE_STORAGE_KEY = 'la_tts_voice';
// User-level default persona — editable any time (voice on or off), applied to
// new voice sessions that don't carry their own persona yet.
const PERSONA_DEFAULT_STORAGE_KEY = 'la_persona_default';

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

export interface UseLiveAssistReturn {
  state: LiveAssistState;
  isLive: boolean;
  /** True once we've checked keys at least once. */
  keyCheckDone: boolean;
  /** True if no LLM provider key OR no Deepgram key — both are required to start. */
  noKey: boolean;
  /** True if the user has a Deepgram API key configured. */
  hasDeepgramKey: boolean;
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
  /** Interim STT hypothesis of the words being spoken right now (mic only). */
  interimText: string | null;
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
  /** Active retry status when the LLM dispatch is being re-attempted; null otherwise. */
  retryStatus: { attempt: number; maxAttempts: number } | null;
  /** Per-session persona (null if none set). Loaded on resume, cleared on new. */
  currentPersona: string | null;
  /** True while the persona editor is open inside the input pill. Pauses hints. */
  isEditingPersona: boolean;
  /** True while the cursor lock is active (forces OS default cursor in-overlay). */
  isCursorLocked: boolean;
  /** Flip the cursor lock on/off. Persisted per user in userStorage. */
  toggleCursorLock: () => void;
  /** Open the persona editor — signals backend to suppress dispatch. */
  startEditingPersona: () => void;
  /** Close the editor WITHOUT saving. The typed draft is discarded by the UI. */
  cancelEditingPersona: () => void;
  /**
   * Save a persona. Empty/whitespace input erases the persona. Persists via
   * REST, pushes the canonical value to the running session over WS, closes
   * the editor. Returns the canonical value (null if erased).
   */
  savePersona: (text: string) => Promise<string | null>;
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
  /** Wipe any on-screen annotation drawings (eraser button). */
  clearAnnotations: () => void;
  /** True while the assistant is locating elements to mark on screen —
   *  drives the "Marking your screen…" indicator that bridges the gap
   *  between the text answer and the marks appearing. */
  isMarkingScreen: boolean;
  /** True when responses are spoken aloud (TTS) in addition to the bubble. */
  ttsEnabled: boolean;
  /** Flip voice responses on/off. Persisted per user; cuts playback on off. */
  toggleTts: () => void;
  /** Active Aura voice id (defaults to DEFAULT_TTS_VOICE). */
  ttsVoice: string;
  /** Pick an Aura voice. Persisted per user; applies from the next reply. */
  setTtsVoice: (voiceId: string) => void;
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
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [audioPaused, setAudioPaused] = useState(false);
  // Deepgram interim hypothesis of what the user is saying RIGHT NOW - the
  // pill shows it live so understanding is visible before the turn ends.
  const [interimText, setInterimText] = useState<string | null>(null);
  const [retryStatus, setRetryStatus] = useState<{ attempt: number; maxAttempts: number } | null>(null);
  // Seeded from the user-level default so the persona button reads active even
  // before any voice session exists; a session's own persona supersedes it.
  const [currentPersona, setCurrentPersona] = useState<string | null>(
    () => getUserStorage(PERSONA_DEFAULT_STORAGE_KEY) || null,
  );
  const [isEditingPersona, setIsEditingPersona] = useState(false);
  const [isMarkingScreen, setIsMarkingScreen] = useState(false);
  // Cursor lock — persisted per user in userStorage. Seeded from storage on
  // mount and re-read on user-storage-ready so a cold overlay launch picks up
  // whatever the user toggled in their last session.
  const [isCursorLocked, setIsCursorLocked] = useState<boolean>(() => {
    return getUserStorage(CURSOR_LOCK_STORAGE_KEY) === '1';
  });
  useEffect(() => {
    const refresh = () => {
      setIsCursorLocked(getUserStorage(CURSOR_LOCK_STORAGE_KEY) === '1');
      setCurrentPersona((prev) => prev ?? (getUserStorage(PERSONA_DEFAULT_STORAGE_KEY) || null));
    };
    window.addEventListener('user-storage-ready', refresh);
    return () => window.removeEventListener('user-storage-ready', refresh);
  }, []);

  const clientRef = useRef<LiveAssistClient | null>(null);
  // Transcript lines accumulate here between hints. They get folded into ONE
  // user message the moment a hint-start arrives, so the chat looks like
  // a normal back-and-forth: user (combined transcripts) → agent (markdown hint).
  const pendingTranscriptsRef = useRef<{ stream: 'mic' | 'sys'; text: string }[]>([]);
  const currentAssistantIdRef = useRef<string | null>(null);
  // A failed turn's error frame is followed by the server's "listening"; this
  // keeps that error up until the next hint starts or the user dismisses it.
  const turnErrorRef = useRef(false);
  const lastStateRef = useRef<LiveAssistState>('idle');
  const messageCounterRef = useRef(0);

  // hint-token batching: a setState per token rebuilds the whole message list
  // many times per second while streaming. Tokens accumulate here and flush
  // once per animation frame — visually identical, a fraction of the renders.
  const pendingTokensRef = useRef<{ id: string | null; text: string; raf: number | null }>({ id: null, text: '', raf: null });
  const flushPendingTokens = useCallback(() => {
    const pending = pendingTokensRef.current;
    if (pending.raf != null) cancelAnimationFrame(pending.raf);
    pendingTokensRef.current = { id: null, text: '', raf: null };
    if (!pending.id || !pending.text) return;
    const { id, text } = pending;
    setLiveMessages((prev) => prev.map((m) =>
      m.messageId === id ? { ...m, content: (m.content || '') + text } : m,
    ));
  }, []);

  // Screen capture state — loop runs while live; visionMessageIds remembers
  // which agent messages were generated with a frame attached so the UI can
  // render the 👁 indicator.
  const captureLoopRef = useRef<ScreenCaptureLoop | null>(null);

  // The merged thread survives voice off/on: session-ready only wipes the
  // displayed messages when the user explicitly started/resumed a session
  // (or when there is real history to replay), not on a plain voice restart.
  const clearOnNextSessionRef = useRef(false);

  // Last set of on-screen annotation marks (and when they appeared). Needed
  // to (a) composite them onto a fresh capture for the backend's verification
  // pass, and (b) wipe them when the screen visibly changes underneath them.
  const lastAnnotationsRef = useRef<{ payload: AnnotationsPayload; shownAt: number } | null>(null);

  const clearAnnotations = useCallback((): void => {
    lastAnnotationsRef.current = null;
    try { (window as any).electronAPI?.liveAnnotations?.clear?.(); } catch { /* ignore */ }
  }, []);

  // ── voice responses (TTS) ──
  // Preference persisted per user; the live value is mirrored into a ref so
  // the stable handleEvent callback always reads the current setting.
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => getUserStorage(TTS_STORAGE_KEY) === '1');
  const ttsEnabledRef = useRef(ttsEnabled);
  ttsEnabledRef.current = ttsEnabled;
  const readStoredVoice = (): string => {
    const v = getUserStorage(TTS_VOICE_STORAGE_KEY) || '';
    return isKnownTtsVoice(v) ? v : DEFAULT_TTS_VOICE;
  };
  const [ttsVoice, setTtsVoiceState] = useState<string>(readStoredVoice);
  const ttsVoiceRef = useRef(ttsVoice);
  ttsVoiceRef.current = ttsVoice;
  useEffect(() => {
    const refresh = () => {
      const v = getUserStorage(TTS_STORAGE_KEY) === '1';
      setTtsEnabled(v);
      ttsEnabledRef.current = v;
      const voice = readStoredVoice();
      setTtsVoiceState(voice);
      ttsVoiceRef.current = voice;
    };
    window.addEventListener('user-storage-ready', refresh);
    return () => window.removeEventListener('user-storage-ready', refresh);
  }, []);

  const setTtsVoice = useCallback((voiceId: string): void => {
    const voice = isKnownTtsVoice(voiceId) ? voiceId : DEFAULT_TTS_VOICE;
    setTtsVoiceState(voice);
    ttsVoiceRef.current = voice;
    setUserStorage(TTS_VOICE_STORAGE_KEY, voice);
    clientRef.current?.setTtsVoice(voice);
  }, []);

  const playerRef = useRef<TtsPlayer | null>(null);
  const sysUnmuteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Barge-in bookkeeping: whether our voice is audible right now, which turn
  // it belongs to, and which turn was interrupted (its late chunks are
  // dropped so the voice can't resume after the user talked over it).
  const isTtsPlayingRef = useRef(false);
  const currentTtsTurnRef = useRef<string | null>(null);
  // Pending per-segment reveal timers for an in-flight synced walkthrough.
  const walkthroughTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const interruptedTtsTurnRef = useRef<string | null>(null);
  const getPlayer = useCallback((): TtsPlayer => {
    if (!playerRef.current) {
      const player = new TtsPlayer();
      // Echo guard: mute the system-audio capture while our own voice plays,
      // with a short tail so speaker reverb doesn't leak into transcription.
      player.onPlayingChange = (playing) => {
        isTtsPlayingRef.current = playing;
        if (sysUnmuteTimerRef.current) {
          clearTimeout(sysUnmuteTimerRef.current);
          sysUnmuteTimerRef.current = null;
        }
        if (playing) {
          clientRef.current?.setSysMuted(true);
        } else {
          sysUnmuteTimerRef.current = setTimeout(() => {
            clientRef.current?.setSysMuted(false);
            sysUnmuteTimerRef.current = null;
          }, 350);
        }
      };
      playerRef.current = player;
    }
    return playerRef.current;
  }, []);

  const toggleTts = useCallback((): void => {
    const next = !ttsEnabledRef.current;
    ttsEnabledRef.current = next;
    setTtsEnabled(next);
    setUserStorage(TTS_STORAGE_KEY, next ? '1' : '0');
    clientRef.current?.setTts(next);
    if (!next) {
      playerRef.current?.stop();
      clientRef.current?.setSysMuted(false);
    }
  }, []);

  // Full-resolution capture for grounding/verification — falls back to the
  // standard 720p capture if the HD IPC is missing (stale main process).
  const captureHd = useCallback(async (): Promise<{ dataUrl: string; displayId?: string } | null> => {
    const api = (window as any).electronAPI?.liveAssist;
    if (!api) return null;
    let result = api.captureFrameHd ? await api.captureFrameHd() : null;
    if (!result || (typeof result === 'object' && 'error' in result)) {
      result = await api.captureFrame?.();
    }
    if (typeof result === 'string') return { dataUrl: result };
    if (result && typeof result === 'object' && typeof result.dataUrl === 'string') {
      return { dataUrl: result.dataUrl, displayId: result.displayId };
    }
    return null;
  }, []);

  // Backend asked for a full-res frame to ground annotation targets against.
  // An empty reply makes it fall back to the cached stream frame.
  const respondToGroundRequest = useCallback(async (turnId: string): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const frame = await captureHd();
      if (!frame) {
        client.sendGroundFrame(turnId, '');
        return;
      }
      const base64 = frame.dataUrl.slice(frame.dataUrl.indexOf(',') + 1);
      client.sendGroundFrame(turnId, base64, frame.displayId);
    } catch {
      try { clientRef.current?.sendGroundFrame(turnId, ''); } catch { /* ignore */ }
    }
  }, [captureHd]);

  // Backend asked for a verification image: capture the screen fresh, bake
  // the current marks onto it (the annotation window is content-protected,
  // so a plain capture can't see them), send it back. An empty reply tells
  // the backend to skip verification rather than wait out its timeout.
  const respondToVerifyRequest = useCallback(async (turnId: string): Promise<void> => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const current = lastAnnotationsRef.current;
      if (!current || current.payload.turnId !== turnId) {
        client.sendVerifyFrame(turnId, '');
        return;
      }
      const frame = await captureHd();
      if (!frame) {
        client.sendVerifyFrame(turnId, '');
        return;
      }
      const composite = await compositeAnnotations(frame.dataUrl, current.payload.items);
      client.sendVerifyFrame(turnId, composite ?? '', frame.displayId);
    } catch {
      try { clientRef.current?.sendVerifyFrame(turnId, ''); } catch { /* ignore */ }
    }
  }, [captureHd]);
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

  // Capture-loop lifecycle is kept separate from the voice session so audio and
  // the WS survive a loop restart (a permission grant, an error retry).
  const startCaptureLoop = useCallback((): void => {
    if (!hasElectron() || captureLoopRef.current) return;
    try {
      const loop = new ScreenCaptureLoop({
        captureFrame: () => (window as any).electronAPI.liveAssist.captureFrame(),
        sendFrame: (payload) => clientRef.current?.sendFrame(payload),
        // Bake current marks into outgoing frames so the model can see
        // (and answer questions about) its own drawings.
        getAnnotationItems: () => lastAnnotationsRef.current?.payload.items ?? null,
        onScreenChanged: () => {
          const current = lastAnnotationsRef.current;
          if (!current) return;
          // Don't wipe a mark that JUST appeared — the change that tripped
          // the hash may be residue of whatever the user was doing when
          // they asked. After that, any real screen change expires marks.
          if (Date.now() - current.shownAt < 1500) return;
          clearAnnotations();
        },
        onError: (err, code) => {
          const msg = extractErrorMessage(err, 'Screen capture failed');
          setScreenError(msg);
          // A grant that landed after launch needs a restart, not a re-grant —
          // route it to the "Restart Crux" message instead of "access revoked".
          if (code === 'screen-permission-restart') {
            setError(toUiError('SCREEN_PERM_RESTART', msg));
          } else if (code === 'screen-permission-denied' || /permission|denied/i.test(msg)) {
            setError(toUiError('SCREEN_PERM_REVOKED', msg));
          }
        },
      });
      captureLoopRef.current = loop;
      loop.start();
      setScreenError(null);
    } catch (err: unknown) {
      setScreenError(extractErrorMessage(err, 'Screen capture unavailable'));
    }
  }, [clearAnnotations]);

  const stopCaptureLoop = useCallback((): void => {
    try { captureLoopRef.current?.stop(); } catch { /* ignore */ }
    captureLoopRef.current = null;
    setWatchingScreen(false);
  }, []);

  const nextMessageId = useCallback((): string => {
    messageCounterRef.current += 1;
    return `live-${Date.now()}-${messageCounterRef.current}`;
  }, []);

  // We pull the main-agent provider id straight from WorkspaceContext's selectedModel.
  // It might be null on first paint; we also push updates if it changes mid-session.
  const workspace = useWorkspace();
  const mainAgentProviderId = workspace.selectedModel?.providerId;

  const refreshKeyAvailability = useCallback(async (): Promise<void> => {
    try {
      const providers = await fetchProviders();
      // opencode Zen free models run keyless, so an LLM is ALWAYS available —
      // Live Assist now only needs a Deepgram (STT) key to start.
      const hasDgKey = providers.some((p) => p.id === 'deepgram' && p.hasKey);
      setHasDeepgramKey(hasDgKey);
      setNoKey(!hasDgKey);
    } catch {
      // If we can't reach the backend, don't block — let start() fail naturally.
      setNoKey(false);
    } finally {
      setKeyCheckDone(true);
    }
  }, []);

  // Initial pre-flight check on mount
  useEffect(() => {
    void refreshKeyAvailability();
  }, [refreshKeyAvailability]);

  const handleEvent = useCallback((ev: LiveAssistEvent) => {
    switch (ev.type) {
      case 'state':
        setState(ev.state);
        if (ev.state === 'listening' && !turnErrorRef.current) setError(null);
        // The turn is over (answered, suppressed, empty or cut during the wait): no retry is pending.
        if (ev.state === 'listening') setRetryStatus(null);
        lastStateRef.current = ev.state;
        break;
      case 'transcript': {
        // Buffer the line; we flush it as a user message when the next hint
        // starts. The "Listening…" / glow signal is now driven by the
        // dedicated `vad` event (real-time, server-side VAD), not by
        // transcript arrival — transcripts are post-utterance and would only
        // flash for a moment after the user already stopped.
        pendingTranscriptsRef.current.push({ stream: ev.stream, text: ev.text });
        // A final replaces the still-forming hypothesis line.
        setInterimText(null);
        break;
      }
      case 'transcript-interim': {
        // Live "understood so far" — mic only (sys interims would flood the
        // pill with the meeting's audio, not the user's own words).
        if (ev.stream === 'mic' && ev.text) setInterimText(ev.text);
        break;
      }
      case 'control-run': {
        // Mac-control feedback; failures surface so "nothing happened" is
        // never silent. Success needs no toast, the action IS the feedback.
        if (!ev.ok) {
          setError({
            title: 'Mac control failed',
            body: ev.summary.slice(0, 140),
            terminal: false,
            severity: 'warning',
          });
        }
        break;
      }
      case 'vad': {
        // Barge-in: the user started talking while the assistant's voice is
        // playing (sys-audio is muted during playback, so an active VAD here
        // can only be the mic). Cut playback NOW, kill server-side synthesis,
        // and drop any chunks of that turn still in flight — the new speech
        // flows into a normal turn and gets answered.
        if (ev.active && isTtsPlayingRef.current) {
          interruptedTtsTurnRef.current = currentTtsTurnRef.current;
          playerRef.current?.stop();
          clientRef.current?.ttsInterrupt();
        }
        // Real-time voice activity from the backend's energy VAD. Drives the
        // listening text + halo glow on the input pill. We bypass the
        // markCapture timer entirely — VAD already debounces internally
        // (700ms speech-end threshold), so the active flag is the truth.
        if (ev.active) {
          setIsCapturing(true);
          setCaptureKind('voice');
          if (captureOffTimerRef.current) {
            clearTimeout(captureOffTimerRef.current);
            captureOffTimerRef.current = null;
          }
          // User just started speaking — force the capture loop to ship a
          // fresh frame on its next tick so the backend's frame cache is
          // guaranteed current by the time dispatch runs. Static screens
          // would otherwise get dedup'd away and the turn would miss vision.
          try { captureLoopRef.current?.forceNextSend(); } catch { /* ignore */ }
        } else {
          // Hold a short tail so a frame-ack pulse mid-speech doesn't
          // immediately flip kind back to 'voice' on the next utterance.
          if (captureOffTimerRef.current) clearTimeout(captureOffTimerRef.current);
          captureOffTimerRef.current = setTimeout(() => {
            setIsCapturing(false);
            setCaptureKind(null);
            captureOffTimerRef.current = null;
          }, 150);
        }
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
      case 'hint-start': {
        if (turnErrorRef.current) {
          turnErrorRef.current = false;
          setError(null);
        }
        // Marks deliberately PERSIST across turns (follow-up questions about
        // a drawn diagram need it on screen). They clear only via the eraser,
        // an asked-for "clear", replacement by new marks, or screen change.
        // Voice is different: a previous turn's speech is stale the moment a
        // new answer starts streaming.
        playerRef.current?.stop();
        setInterimText(null);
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
        // Replace the thread on explicit new/resume or when there's history;
        // a plain voice restart keeps the messages already on screen.
        const replaceThread = clearOnNextSessionRef.current || replay.length > 0;
        clearOnNextSessionRef.current = false;
        if (replaceThread) {
          setLiveMessages(replay);
          setVisionMessageIds(new Set());
        }
        // Drop any in-progress local state from the previous session.
        pendingTranscriptsRef.current = [];
        currentAssistantIdRef.current = null;
        setCostUsd(0);
        // Adopt the session's persona; a FRESH session (no history) inherits
        // the user-level default (pushed to the backend so dispatch actually
        // uses it). Resumed sessions keep whatever they had — including none.
        const defaultPersona = replay.length === 0 ? (getUserStorage(PERSONA_DEFAULT_STORAGE_KEY) || null) : null;
        if (ev.persona) {
          setCurrentPersona(ev.persona);
        } else if (defaultPersona) {
          setCurrentPersona(defaultPersona);
          void saveLiveAssistSessionPersona(ev.sessionId, defaultPersona)
            .then(() => clientRef.current?.updatePersona())
            .catch(() => { /* default stays local; user can re-save from the editor */ });
        } else {
          setCurrentPersona(null);
        }
        setIsEditingPersona(false);
        break;
      }
      case 'persona-editing':
        setIsEditingPersona(ev.editing);
        break;
      case 'persona-updated':
        setCurrentPersona(ev.persona);
        break;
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
        pendingTokensRef.current.id = id;
        pendingTokensRef.current.text += ev.text;
        if (pendingTokensRef.current.raf == null) {
          pendingTokensRef.current.raf = requestAnimationFrame(() => flushPendingTokens());
        }
        break;
      }
      case 'hint-end': {
        // Flush any tokens still waiting on their animation frame FIRST — the
        // empty-bubble check below must see the full streamed content.
        flushPendingTokens();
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
      case 'annotations': {
        const payload: AnnotationsPayload = {
          turnId: ev.turnId,
          displayId: ev.displayId,
          items: ev.items,
          ttlMs: ev.ttlMs,
          guide: ev.guide,
          paceTotalMs: ev.paceTotalMs,
        };
        lastAnnotationsRef.current = { payload, shownAt: Date.now() };
        setIsMarkingScreen(false); // marks are visible — indicator's job is done
        try { (window as any).electronAPI?.liveAnnotations?.show?.(payload); } catch { /* ignore */ }
        break;
      }
      // Synced-walkthrough conductor (plays segment audio, reveals marks in
      // step). DORMANT — backend only sends this for [WALKTHROUGH] replies.
      case 'walkthrough': {
        const segments = ev.segments;
        if (segments.length === 0) break;
        // New performance — drop any pending reveals from a prior one.
        walkthroughTimersRef.current.forEach(clearTimeout);
        walkthroughTimersRef.current = [];
        setIsMarkingScreen(false);
        const player = getPlayer();
        let cumulative: AnnotationsPayload['items'] = [];
        let offsetMs = 0;
        segments.forEach((seg) => {
          cumulative = cumulative.concat(seg.primitives);
          const snapshot = cumulative.slice();
          // Reveal this segment's cumulative marks when its narration starts —
          // the cursor (driven mode) flies to the newest one.
          const timer = setTimeout(() => {
            const payload: AnnotationsPayload = {
              turnId: ev.turnId,
              displayId: ev.displayId,
              items: snapshot,
              ttlMs: 0,
              guide: true,
              driven: true,
            };
            lastAnnotationsRef.current = { payload, shownAt: Date.now() };
            try { (window as any).electronAPI?.liveAnnotations?.show?.(payload); } catch { /* ignore */ }
          }, offsetMs);
          walkthroughTimersRef.current.push(timer);
          if (seg.audioBase64) {
            const rate = Number((seg.mime.match(/rate=(\d+)/) || [])[1] || 24000);
            player.enqueuePcm(seg.audioBase64, rate);
          }
          offsetMs += seg.ms;
        });
        break;
      }
      case 'annotations-clear':
        walkthroughTimersRef.current.forEach(clearTimeout);
        walkthroughTimersRef.current = [];
        clearAnnotations();
        break;
      case 'verify-request':
        void respondToVerifyRequest(ev.turnId);
        break;
      case 'ground-frame-request':
        void respondToGroundRequest(ev.turnId);
        break;
      case 'annotation-status':
        // Bridge the gap between the (fast) text and the marks landing: show
        // "Marking your screen…" from grounding-start until drawn/failed.
        if (ev.phase === 'grounding') setIsMarkingScreen(true);
        else if (ev.phase === 'drawn' || ev.phase === 'failed') setIsMarkingScreen(false);
        break;
      case 'tts-chunk': {
        if (!ttsEnabledRef.current) break;
        // Chunks of a barged-in turn are dead — without this the voice would
        // resume from frames that were already in flight when we interrupted.
        if (ev.turnId && ev.turnId === interruptedTtsTurnRef.current) break;
        currentTtsTurnRef.current = ev.turnId || null;
        // Streaming path sends raw PCM ("audio/pcm16;rate=24000") — scheduled
        // instantly. Anything else goes through container decoding.
        const pcmMatch = /^audio\/pcm16(?:;rate=(\d+))?$/.exec(ev.mime);
        if (pcmMatch) {
          getPlayer().enqueuePcm(ev.audioBase64, Number(pcmMatch[1] || 24000));
        } else {
          void getPlayer().enqueue(ev.audioBase64);
        }
        break;
      }
      case 'tts-end':
        break;
      case 'error': {
        const ui = toUiError(ev.code as LiveAssistErrorCode, ev.message, ev.providerId);
        // Error while thinking = this turn failed. Flush its words into the
        // thread now, or they'd merge into the next turn's bubble.
        turnErrorRef.current = ev.turn === true || lastStateRef.current === 'thinking';
        const pending = pendingTranscriptsRef.current;
        const additions: Message[] = [];
        if (turnErrorRef.current && pending.length > 0) {
          pendingTranscriptsRef.current = [];
          additions.push({ role: 'user', content: pending.map((t) => t.text).join('\n'), messageId: nextMessageId() });
        }
        // Only this turn's own failure goes where the answer would have been; session errors
        // (Deepgram, provider re-resolve) stay in the banner. Timeout/empty texts are already full sentences.
        if (ev.turn) {
          const full = ev.code === 'TIMEOUT' || ev.code === 'EMPTY_RESPONSE';
          additions.push({ role: 'agent', content: full ? ui.body : `${ui.title}: ${ui.body}`, messageId: nextMessageId() });
          // The banner stays only to carry an action button (e.g. Open Settings), without repeating the text.
          setError(ui.action ? { ...ui, body: '' } : null);
        } else {
          setError(ui);
        }
        if (additions.length > 0) setLiveMessages((prev) => [...prev, ...additions].slice(-MAX_LIVE_MESSAGES));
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
  }, [clearAnnotations, respondToVerifyRequest, respondToGroundRequest, getPlayer, flushPendingTokens]);

  const start = useCallback(async (): Promise<void> => {
    if (clientRef.current) return;

    // Pre-flight check: only Deepgram (STT) is required now — opencode Zen free
    // models run keyless, so an LLM is always available.
    await refreshKeyAvailability();
    const providers = await fetchProviders().catch(() => []);
    const hasDgKey = providers.some((p) => p.id === 'deepgram' && p.hasKey);
    if (!hasDgKey) {
      setNoKey(true);
      setError(toUiError('NO_KEY', 'Add a Deepgram API key in Settings to use Live Assist.'));
      return;
    }
    setNoKey(false);

    if (!hasElectron()) {
      setError(toUiError('INTERNAL', 'Live Assist only runs inside the desktop app.'));
      return;
    }

    turnErrorRef.current = false;
    setError(null);
    setState('connecting');

    const startRes = await (window as any).electronAPI.liveAssist.start();
    if (!startRes?.ok) {
      setError(toUiError('BACKEND_UNREACHABLE', startRes?.error || 'Backend not ready.'));
      setState('idle');
      return;
    }

    const token = getLocalToken() ?? '';

    const client = new LiveAssistClient(handleEvent);
    clientRef.current = client;
    await client.start({
      wsUrl: startRes.wsUrl,
      token,
      captureSystemAudio: Boolean(startRes.hasLoopback),
      mainAgentProviderId,
    });
    // Push the persisted voice preferences so the session starts with them.
    client.setTts(ttsEnabledRef.current);
    client.setTtsVoice(ttsVoiceRef.current);

    // Bring up the 1 fps screen-capture loop. Frames only ship when their
    // perceptual hash changes meaningfully. Backend caches one frame and
    // attaches it to LLM calls when the turn references the screen.
    startCaptureLoop();
  }, [handleEvent, mainAgentProviderId, refreshKeyAvailability, startCaptureLoop]);

  const stop = useCallback(async (): Promise<void> => {
    const c = clientRef.current;
    clientRef.current = null;
    if (c) await c.stop();
    stopCaptureLoop();
    clearAnnotations();
    setIsMarkingScreen(false);
    setInterimText(null);
    playerRef.current?.stop();
    if (sysUnmuteTimerRef.current) {
      clearTimeout(sysUnmuteTimerRef.current);
      sysUnmuteTimerRef.current = null;
    }
    try {
      if (hasElectron()) await (window as any).electronAPI.liveAssist.stop();
    } catch { /* ignore */ }
    // liveMessages and visionMessageIds deliberately survive — voice off must
    // not blank the merged thread; a later new/resume session replaces them.
    pendingTranscriptsRef.current = [];
    currentAssistantIdRef.current = null;
    setScreenError(null);
    if (captureOffTimerRef.current) {
      clearTimeout(captureOffTimerRef.current);
      captureOffTimerRef.current = null;
    }
    setIsCapturing(false);
    setCaptureKind(null);
    setResolvedProvider(null);
    setCostUsd(0);
    setCurrentSessionId(null);
    setSessionTitle(null);
    setAudioPaused(false);
    setRetryStatus(null);
    // A failed turn's banner must not outlive the session.
    turnErrorRef.current = false;
    setError(null);
    setCurrentPersona(getUserStorage(PERSONA_DEFAULT_STORAGE_KEY) || null);
    setIsEditingPersona(false);
    setState('idle');
  }, [clearAnnotations, stopCaptureLoop]);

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
        await clearLiveAssistPrefs();
      } else {
        await saveLiveAssistPrefs({ explicitProvider: providerId, explicitModel: modelId });
      }
      clientRef.current?.refreshResolved();
    } catch (err: unknown) {
      setError(toUiError('INTERNAL', extractErrorMessage(err, 'Could not save model preference.')));
    }
  }, []);

  // ── Session lifecycle (B4) ──

  const newSession = useCallback((): void => {
    clearOnNextSessionRef.current = true;
    clientRef.current?.newSession();
  }, []);

  const resumeSession = useCallback((sessionId: string): void => {
    clearOnNextSessionRef.current = true;
    clientRef.current?.resumeSession(sessionId);
  }, []);

  const listSessions = useCallback(async (): Promise<LiveAssistSessionListing[]> => {
    try {
      return await listLiveAssistSessions();
    } catch (err: unknown) {
      setError(toUiError('INTERNAL', extractErrorMessage(err, 'Could not load past sessions.')));
      return [];
    }
  }, []);

  const deleteSession = useCallback(async (sessionId: string): Promise<void> => {
    try {
      await deleteLiveAssistSession(sessionId);
    } catch (err: unknown) {
      setError(toUiError('INTERNAL', extractErrorMessage(err, 'Could not delete that session.')));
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

  const toggleCursorLock = useCallback((): void => {
    setIsCursorLocked((prev) => {
      const next = !prev;
      setUserStorage(CURSOR_LOCK_STORAGE_KEY, next ? '1' : '0');
      return next;
    });
  }, []);

  // ── Persona editor ──
  // `start` and `cancel` only flip a state flag + send a WS signal so the
  // backend pauses dispatch; no persistence. The editor textarea draft lives
  // in the input pill component and is discarded on cancel by design.

  const startEditingPersona = useCallback((): void => {
    setIsEditingPersona(true);
    clientRef.current?.setPersonaEditing(true);
  }, []);

  const cancelEditingPersona = useCallback((): void => {
    setIsEditingPersona(false);
    clientRef.current?.setPersonaEditing(false);
  }, []);

  const savePersona = useCallback(async (text: string): Promise<string | null> => {
    const raw = text ?? '';
    // "Saved blank = erase" semantics — we send null for empty/whitespace.
    const trimmed = raw.trim();
    const payload = trimmed.length === 0 ? null : trimmed;
    const sessionId = currentSessionId;
    if (!sessionId) {
      // No voice session running — save as the user-level default persona.
      // It's applied automatically the next time a voice session starts.
      setUserStorage(PERSONA_DEFAULT_STORAGE_KEY, payload ?? '');
      setCurrentPersona(payload);
      setIsEditingPersona(false);
      clientRef.current?.setPersonaEditing(false);
      return payload;
    }
    try {
      const res = await saveLiveAssistSessionPersona(sessionId, payload);
      const canonical = res.persona;
      setCurrentPersona(canonical);
      // Tell the running session to refresh its in-memory persona AND close
      // the editor pause. Order matters: persona-update first so the next
      // dispatch uses the new value; persona-edit-end second so dispatch can
      // resume with the fresh value already loaded.
      clientRef.current?.updatePersona();
      clientRef.current?.setPersonaEditing(false);
      setIsEditingPersona(false);
      return canonical;
    } catch (err: unknown) {
      setError(toUiError('INTERNAL', extractErrorMessage(err, 'Could not save persona.')));
      // Keep the editor open so the user can retry or cancel — don't silently
      // lose their text on a failed save.
      return currentPersona;
    }
  }, [currentSessionId, currentPersona]);

  const dismissError = useCallback(() => {
    turnErrorRef.current = false;
    setError(null);
  }, []);

  // Push main-agent provider changes to a running session
  useEffect(() => {
    clientRef.current?.setMainAgentProvider(mainAgentProviderId);
  }, [mainAgentProviderId]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { void stop(); };
  }, []);

  const isLive = useMemo(
    () => state === 'listening' || state === 'connecting' || state === 'reconnecting' || state === 'thinking',
    [state],
  );

  return {
    state, isLive, keyCheckDone, noKey, hasDeepgramKey,
    liveMessages, visionMessageIds, watchingScreen, screenError,
    isCapturing, captureKind, interimText,
    error, resolvedProvider, costUsd,
    currentSessionId, sessionTitle, audioPaused,
    retryStatus,
    currentPersona, isEditingPersona,
    startEditingPersona, cancelEditingPersona, savePersona,
    isCursorLocked, toggleCursorLock,
    start, stop, toggle, manualTrigger, setProviderPref,
    newSession, resumeSession, listSessions, deleteSession,
    sendTypedMessage, toggleAudioPause,
    clearAnnotations, isMarkingScreen,
    ttsEnabled, toggleTts, ttsVoice, setTtsVoice,
    dismissError, refreshKeyAvailability,
  };
};
