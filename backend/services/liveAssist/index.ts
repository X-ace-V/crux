// services/liveAssist/index.ts
// Per-connection session manager. Owns:
//   - dual StreamingDeepgramSessions (mic + sys)
//   - rolling transcript buffer (last 30s)
//   - main-agent provider hint (set by renderer at session start)
//   - active hint AbortController (newer trigger cancels older one)
//   - pause-based trigger logic with cooldown + mic-side question gate
//   - cumulative cost meter

import { StreamingDeepgramSession, type TranscriptEvent, type OnTranscript } from './streamingDeepgram.js';
import { warmUpVad, VadSession } from './vadWorker.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { redactKeys } from '../../lib/redact.js';
import { FrameStore, type CachedFrame } from './frameStore.js';
import {
  newSessionId,
  appendTurn as persistTurn,
  loadSessionMessages,
  dropIfEmpty,
  updateLiveSessionTitle,
  getLiveSessionPersona,
  type LiveAssistMessage,
} from './sessionStore.js';
import {
  buildLiveAssistAboutBlock,
  extractAndCommitProfile,
} from './userProfile.js';
import { createLogger } from '../../utils/logger.js';
import { LiveAssistError, makeError, ERROR_DETAIL_MAX_CHARS } from './errors.js';
import {
  resolveProvider,
  streamHint,
  estimateHintCostUsd,
  isFreeModel,
  type ResolvedProvider,
} from './llm/index.js';
import { isLiveAssistProvider, buildAnnotationPrompt, buildSystemPrompt } from './llm/types.js';
import type { TriggerReason, TranscriptLine } from './llm/types.js';
import { runWithUserDb } from '../storage/database.js';
import { generateTitle } from '../ai/titleGenerator.js';
import { recordLiveAssistHint } from '../usage/liveAssistUsage.js';
import { StreamFenceFilter, type DrawBlock } from './annotations/fenceFilter.js';
import { parseControlBlock, runControlCommands, controlSummary } from './control.js';
import type { AnnotationPrimitive } from './annotations/types.js';
import type { LlmUsage } from './annotations/grounding.js';
import { AnnotationTurnRunner, GROUND_FRAME_TIMEOUT_MS, type ClientFrame } from './annotations/turnRunner.js';
import { summarizeBlocksForHistory } from './annotations/summarize.js';
import { prewarmAxHelper } from './ax/axGrounding.js';
import { MarkStreamParser } from './annotations/inlineMarkParser.js';
import { buildWalkthroughTimeline } from './annotations/walkthroughTimeline.js';
import { synthesizeSegments } from './tts/walkthroughTts.js';
import { LIVE_ASSIST_GROUNDING_MODEL } from './llm/modelMap.js';
import { TtsTurnStreamer, DEFAULT_TTS_VOICE, sanitizeTtsVoice } from './tts/streamer.js';

// "Visual" turn detection: words/phrases that suggest the user is asking
// about something on their screen. When the current turn matches, we attach
// the latest cached frame to the LLM call.
const VISUAL_REFERENCE_PATTERN = /\b(this|that|these|those|here|screen|page|tab|window|see|look|show|shown|displayed|visible|on (?:my|the) (?:screen|display|monitor)|what(?:'s| is) (?:on|in) (?:my|the)|what am i (?:looking at|seeing)|read|reading|open|highlighted|error|exception|stack ?trace|code|button|menu|dialog|popup|image|picture|chart|graph|diagram|table|form|field|video|webpage|document)\b/i;

const log = createLogger('LIVE-ASSIST');

const MAX_OUTPUT_TOKENS = 4096;
// Explicit marking/drawing intent. The Tier 2 planner only runs when the
// user's words match — drawing is opt-in, never a side effect of a normal
// question or an action request.
const DRAW_INTENT_PATTERN = /\b(circle|underline|highlight|mark|annotate|label|draw|sketch|diagram|flowchart|show me|point (?:at|to|out)|where(?:'s| is| are| do| can)|which (?:one|button|icon|field|option|tab)|guide me|walk me through|trace|erase|clear (?:the )?(?:marks?|drawings?|annotations?|screen))\b/i;
// The Tier 2 planner emits only JSON drawing blocks, but a free-form diagram
// (an architecture sketch, a flowchart) easily runs past 512 tokens — every
// such plan was hitting MAX_TOKENS and the truncated block drew nothing.
const ANNOTATION_PLAN_MAX_TOKENS = 2048;
// Grace window after VAD reports BOTH streams silent. Catches late Deepgram
// finalizations so they land in the same turn instead of triggering a second
// one. VAD speech-end also fires a Deepgram Finalize (see handleVadEnd), which
// flushes the final transcript immediately — that is what lets this window and
// VAD's 350ms speech-end threshold stay this tight (~550ms of silence before
// the LLM is asked anything, down from ~900ms).
const DISPATCH_GRACE_MS = 200;
// How long turn completion waits for the Tier 2 planner to finish, for the
// history drawing-note. Bounded: a big draw plan streams seconds past the
// spoken answer, and holding the turn open queued the user's next speech
// behind an already-finished reply. On timeout the note is skipped — the
// marks themselves still draw (the runner is fed independently).
const ANNOTATION_NOTE_WAIT_MS = 1_500;

export type LiveAssistOutbound =
  | { type: 'ready' }
  | { type: 'transcript'; stream: 'mic' | 'sys'; text: string; durationMs: number; endedAt: number }
  | { type: 'transcript-interim'; stream: 'mic' | 'sys'; text: string }
  | { type: 'control-run'; turnId: string; ok: boolean; summary: string }
  | { type: 'status'; state: 'listening' | 'thinking' | 'idle' }
  | { type: 'error'; code: string; message: string; terminal: boolean; providerId?: string; retryAfterMs?: number; turn?: true }
  | { type: 'provider-resolved'; providerId: string; modelId: string; source: string }
  | { type: 'frame-ack'; hash: string; ageMs: number }
  | { type: 'hint-start'; providerId: string; modelId: string; source: string; triggerReason: TriggerReason; usedFrame: boolean; turnId: string }
  | { type: 'hint-token'; text: string }
  | { type: 'hint-end'; usd: number; inputTokens: number; outputTokens: number; stopReason: string }
  | { type: 'cost'; usdSession: number }
  // Session lifecycle (added in B4)
  | { type: 'session-ready'; sessionId: string; title: string | null; messages: LiveAssistMessage[]; persona: string | null }
  | { type: 'title-update'; sessionId: string; title: string }
  | { type: 'audio-paused'; paused: boolean }
  // Persona editor (overlay-only). `editing` flips true/false as the user
  // opens/closes the in-pill persona editor; hint dispatch is short-circuited
  // while editing is true. `persona-updated` carries the canonical sanitized
  // value after a successful save so the frontend and backend agree.
  | { type: 'persona-editing'; editing: boolean }
  | { type: 'persona-updated'; sessionId: string; persona: string | null }
  // Retry status (added in B5) — emitted before each retry attempt so the UI
  // can show "Reconnecting… (3/10)" instead of a confusing silent pause.
  | { type: 'retrying'; attempt: number; maxAttempts: number; nextWaitMs: number }
  // Real-time voice activity. `active` flips true on speech-start (either
  // mic or system audio), false when ALL streams have been silent for at
  // least VAD's MIN_SILENCE_TO_END_MS. Drives the input pill's "Listening…"
  // text + halo glow on the frontend — Deepgram transcripts are too late
  // (post-utterance) to use for a real-time signal.
  | { type: 'vad'; active: boolean }
  // On-screen annotations. `annotations` replaces whatever is currently
  // drawn (mode is always replace — a correction round re-sends the full
  // set). displayId targets the monitor the grounded frame came from;
  // undefined → renderer draws on the cursor's display.
  | { type: 'annotations'; turnId: string; displayId?: string; items: AnnotationPrimitive[]; ttlMs: number; guide?: boolean; paceTotalMs?: number }
  // Synced walkthrough: ordered segments the overlay plays one at a time.
  | { type: 'walkthrough'; turnId: string; displayId?: string; segments: Array<{ text: string; primitives: AnnotationPrimitive[]; audioBase64: string; mime: string; ms: number }> }
  | { type: 'annotations-clear' }
  // Verification round-trip: backend asks the renderer for a fresh frame
  // with the current marks composited onto it (the annotation overlay is
  // content-protected, so a plain capture can't see its own marks).
  | { type: 'verify-request'; turnId: string }
  // Grounding round-trip: backend asks for a fresh FULL-RESOLUTION capture
  // (the 1fps stream frame is a 720p thumbnail — too blurry to locate small
  // UI elements precisely).
  | { type: 'ground-frame-request'; turnId: string }
  // Progress breadcrumbs for the UI (safe to ignore).
  | { type: 'annotation-status'; turnId: string; phase: 'grounding' | 'drawn' | 'verifying' | 'verified' | 'corrected' | 'failed' }
  // Spoken response (TTS). Ordered audio chunks per sentence; tts-end marks
  // the last chunk of a turn. Only sent while the renderer has voice enabled.
  | { type: 'tts-chunk'; turnId: string; seq: number; audioBase64: string; mime: string }
  | { type: 'tts-end'; turnId: string };

// Retryable error codes — a blip (5xx, overloaded upstream, timeout) gets ONE quick retry, then the
// provider's own text is shown and the turn ends; the next utterance tries again. A long silent retry
// budget (was 10x15s) left the overlay on "thinking" for minutes. 4xx (auth / model-not-found / quota)
// and RATE_LIMIT are never retried: a wrong key or a daily cap (OpenRouter free: 50/day) won't clear.
const RETRYABLE_CODES = new Set(['NETWORK', 'TIMEOUT', 'INTERNAL']);
const MAX_RETRY_ATTEMPTS = 1;
const RETRY_WAIT_MS = 1_000;
// shortcut: flat token guess for an attached frame (providers bill 250-1600), used only to cost a
// turn cut before the provider sent usage; upgrade to per-provider image math if the meter must be exact.
const FRAME_TOKENS_ESTIMATE = 1_500;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// Keyless opencode can only run free models, whatever their id looks like.
const isFreeTurn = (r: ResolvedProvider): boolean => (r.providerId === 'opencode' && !r.apiKey) || isFreeModel(r.modelId);
const costUsd = (r: ResolvedProvider, inputTokens: number, outputTokens: number): number =>
  isFreeTurn(r) ? 0 : estimateHintCostUsd(r.modelId, inputTokens, outputTokens);
// No sign of life within this long of sending the request → abort and end the turn. Free: the first
// content or reasoning delta (free routers often send headers at ~10s and then fail; healthy ones send
// data in ≤2.3s). Paid: 2xx headers, since some reason silently before their first text (Grok-4,
// Gemini Pro, Anthropic with thinking omitted). After the first delta, `stall` is the longest gap
// allowed between deltas. SSE keepalives never count. Mutable so the smoke test can shorten them.
export const FIRST_DATA_CUTOFF_MS = { free: 5_000, paid: 10_000, stall: 20_000 };
const EMPTY_REPLY_MESSAGE = 'The model sent an empty reply. Try again or pick another model.';

// Turn transcript lines with [USER]/[OTHER] labels — the shape both the Tier 2
// planner request and the persisted user message use.
const formatTurnLines = (lines: TranscriptLine[]): string =>
  lines.map((line) => `${line.stream === 'mic' ? '[USER]' : '[OTHER]'}: ${line.text}`).join('\n');

export interface LiveAssistSessionDeps {
  userId: string;
  send: (msg: LiveAssistOutbound) => void;
}

export class LiveAssistSession {
  private mic: StreamingDeepgramSession | null = null;
  private sys: StreamingDeepgramSession | null = null;
  private deps: LiveAssistSessionDeps;
  private closed = false;
  private onTranscript: OnTranscript;

  // Provider state
  private mainAgentProviderHint: string | undefined;
  private lastResolved: ResolvedProvider | null = null;
  private usdSession = 0;

  // Latest screen frame, pushed by the renderer over WS. The dispatcher
  // attaches it to LLM calls when the current turn references the screen.
  private frameStore = new FrameStore();

  // Persistence + history. currentSessionId is generated immediately so the
  // renderer has something to display, but the session ROW is lazy-created
  // on first appendTurn — toggling on/off without speaking leaves no DB row.
  // loadedHistory carries prior messages on resume so the dispatcher can
  // include them as context.
  private currentSessionId: string = newSessionId();
  private loadedHistory: LiveAssistMessage[] = [];
  private titleGenerated = false;
  private audioPaused = false;
  // Voice responses (TTS). Renderer-owned preferences, pushed over WS; the
  // active streamer is tracked so toggling off mid-reply cuts synthesis.
  private ttsEnabled = false;
  private ttsVoice: string = DEFAULT_TTS_VOICE;
  private activeTts: TtsTurnStreamer | null = null;
  // Per-session persona, session-scoped. Loaded from DB on resume, cleared
  // on new session. Injected into the system prompt at dispatch time.
  private currentPersona: string | null = null;
  // True while the user is typing in the persona editor. Hint dispatch is
  // short-circuited so the agent doesn't answer while the user is composing
  // instructions to shape its future voice. Flips back to false on save/cancel.
  private personaEditing = false;
  // Pre-assembled "About the user" block for this user (merged from global
  // user_facts + live_assist_user_profile). Rebuilt on start / new / resume.
  // Null when the user has no relevant facts — caller skips injection.
  private userAbout: string | null = null;
  // Tracks where "this session's new turns" start within loadedHistory so the
  // extractor only sees what actually happened during THIS connection. For
  // a resumed session, this is the length of the resumed history; for a
  // fresh session, zero. Reset on newSession / resumeSession.
  private turnsBaseline = 0;

  // Turn-based dispatch state machine.
  //   - 'idle'        : no speech accumulated, no LLM call running.
  //   - 'collecting'  : at least one transcript in currentTurn, waiting for
  //                     the grace window after both streams go silent.
  //   - 'dispatching' : LLM call in flight. New transcripts go into
  //                     nextTurnQueue and are dispatched the moment the
  //                     current call finishes.
  // This kills the bug where the LLM was answering an older question while
  // the visible user bubble showed a newer one — the LLM now ONLY sees the
  // transcripts of the turn it's being asked to respond to.
  private mode: 'idle' | 'collecting' | 'dispatching' = 'idle';
  /** Abort handle for the in-flight turn's LLM streams (Tier 1 + Tier 2).
   *  User speech mid-answer aborts them so the follow-up never waits behind
   *  an answer the user has already talked over. */
  private turnAbort: AbortController | null = null;
  private turnAbortedByUser = false;
  /** True once the in-flight turn has emitted at least one token — gates
   *  barge-in aborts so a stale signal can't kill a turn that hasn't spoken. */
  private turnHasStreamed = false;
  private currentTurn: TranscriptLine[] = [];
  private nextTurnQueue: TranscriptLine[] = [];
  private graceTimer: NodeJS.Timeout | null = null;

  // Per-stream VAD — drives both the live `vad` event sent to the UI and
  // the dispatch trigger. We need per-stream so a sys-audio voiceover doesn't
  // make the mic-VAD think the user is talking, and vice versa.
  private micVad = new VadSession();
  private sysVad = new VadSession();
  private micSpeaking = false;
  private sysSpeaking = false;
  private vadActive = false;

  constructor(deps: LiveAssistSessionDeps) {
    this.deps = deps;
    this.onTranscript = (ev: TranscriptEvent) => {
      if (this.closed) return;
      // Persona editor is open → "agent cannot hear/see" per spec. Drop the
      // transcript entirely: don't forward to the UI (no user bubble appears
      // for speech-during-edit) and don't feed the turn buffer (no hint will
      // ever fire for it). Matches the user's mental model: while composing
      // the persona, this slice of time is off the record.
      if (this.personaEditing) return;
      // Interim hypotheses only feed the pill's "understood so far" line —
      // they never reach the turn buffer or paint a user bubble.
      if (ev.interim) {
        this.deps.send({ type: 'transcript-interim', stream: ev.stream, text: ev.text });
        return;
      }
      // Forward raw transcript to the UI so the frontend's pendingTranscripts
      // buffer can paint the user message at the next hint-start. Transcripts
      // arrive over WS in the same order as they accumulate here, so the
      // frontend's user bubble matches what the LLM actually sees.
      this.deps.send({
        type: 'transcript',
        stream: ev.stream,
        text: ev.text,
        durationMs: ev.durationMs,
        endedAt: ev.endedAt,
      });
      this.handleNewTranscript({ stream: ev.stream, text: ev.text, endedAt: ev.endedAt });
    };
  }

  async start(): Promise<void> {
    try {
      // Inside the try so NO_KEY reaches the client as an error frame before the socket closes.
      await this.bringUpStt();
      // Fresh session → turnsBaseline is 0 (nothing accumulated yet).
      this.turnsBaseline = 0;
      await this.reloadUserAbout();
      this.deps.send({ type: 'ready' });
      this.deps.send({ type: 'status', state: 'listening' });
      this.publishResolved();
      this.publishSessionReady();
    } catch (err) {
      const e = err instanceof LiveAssistError
        ? err
        : makeError('INTERNAL', 'Live Assist failed to start.', { cause: err });
      this.sendError(e);
      throw e;
    }
  }

  /**
   * Merge global user_facts (filtered) + live_assist_user_profile into the
   * About-the-user block and cache it on the session. Called on start,
   * newSession, and resumeSession — facts don't change mid-session.
   */
  private async reloadUserAbout(): Promise<void> {
    try {
      const block = await runWithUserDb(this.deps.userId, () => buildLiveAssistAboutBlock());
      this.userAbout = block && block.trim().length > 0 ? block : null;
    } catch (err) {
      log.warn(`reloadUserAbout failed`, err);
      this.userAbout = null;
    }
  }

  /**
   * End the current session (drop empty rows) and start a fresh in-memory
   * session id. The renderer hits this from the "new chat" button while live
   * mode is active. No DB row is created until the first turn dispatches.
   */
  async newSession(): Promise<void> {
    if (this.closed) return;
    // Before switching ids, run the extractor on the session being closed so
    // we capture anything worth remembering from it. Fire-and-forget so the
    // user's "new chat" tap feels instant.
    this.fireProfileExtraction();
    await this.endActiveSession();
    this.currentSessionId = newSessionId();
    this.loadedHistory = [];
    this.turnsBaseline = 0;
    this.titleGenerated = false;
    this.usdSession = 0;
    this.currentPersona = null;
    this.personaEditing = false;
    await this.reloadUserAbout();
    this.deps.send({ type: 'cost', usdSession: 0 });
    this.deps.send({ type: 'annotations-clear' });
    this.publishSessionReady();
  }

  /**
   * Resume a past session. Loads its messages from DB (so the renderer can
   * show the prior chat) and seeds loadedHistory so the next turn's LLM call
   * gets the conversation context.
   */
  async resumeSession(sessionId: string): Promise<void> {
    if (this.closed) return;
    // Extract from the session we're leaving BEFORE switching ids.
    this.fireProfileExtraction();
    await this.endActiveSession();
    this.currentSessionId = sessionId;
    try {
      const { messages, persona } = await runWithUserDb(this.deps.userId, () => ({
        messages: loadSessionMessages(sessionId, this.deps.userId),
        persona: getLiveSessionPersona(sessionId, this.deps.userId),
      }));
      this.loadedHistory = messages;
      this.currentPersona = persona;
      this.personaEditing = false;
      // Resuming: new turns accumulate AFTER this point, not over the replayed history.
      this.turnsBaseline = messages.length;
      // Skip title generation if title already exists (most resumed sessions).
      this.titleGenerated = messages.length > 0;
      this.usdSession = 0;
      await this.reloadUserAbout();
      this.deps.send({ type: 'cost', usdSession: 0 });
      this.deps.send({ type: 'annotations-clear' });
      this.publishSessionReady();
    } catch (err) {
      log.warn(`resume failed for ${sessionId}`, err);
      this.sendError(makeError('INTERNAL', 'Could not load that session.', { cause: err }));
    }
  }

  /**
   * Fire-and-forget extraction of the current session's NEW turns into the
   * live_assist_user_profile store. Called at every session-boundary event:
   * newSession, resumeSession, and close. Silent on failure — extraction is
   * best-effort personalization, never blocking the user flow.
   */
  private fireProfileExtraction(): void {
    if (!this.lastResolved) return;
    const providerId = this.lastResolved.providerId;
    const userId = this.deps.userId;
    const sessionId = this.currentSessionId;
    const newTurns = this.loadedHistory.slice(this.turnsBaseline).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    if (newTurns.length === 0) return;
    // Don't await — extraction runs in the background. Errors are logged
    // inside the helper.
    void extractAndCommitProfile({
      userId,
      sessionId,
      providerId,
      newTurns,
    }).catch((err) => log.warn(`profile extraction failed for ${sessionId}`, err));
  }

  /**
   * Persona editor open/close signal from the renderer. While editing is true
   * we still transcribe audio (so history remains contiguous for the user's
   * prior turns) but suppress hint dispatch — the agent shouldn't answer
   * while the user is composing instructions to change its behavior.
   */
  setPersonaEditing(editing: boolean): void {
    if (this.closed) return;
    if (this.personaEditing === editing) return;
    this.personaEditing = editing;
    this.deps.send({ type: 'persona-editing', editing });
    if (editing) {
      // Announce "paused" to the UI so the listening halo clears. Also drop
      // any buffered turn — speech before the edit started shouldn't trigger
      // a hint post-save, because the user explicitly paused the agent.
      this.deps.send({ type: 'vad', active: false });
      this.currentTurn = [];
      this.clearGraceTimer();
    }
  }

  /**
   * Pull the current persona from the DB into the in-memory session state.
   * Called after the renderer has persisted a new value via REST; we don't
   * trust any string the WS client sends because the WS endpoint doesn't
   * re-run the REST sanitizer. Re-reading from the DB means only the
   * canonical (REST-sanitized) value can ever flow into the LLM prompt.
   */
  async refreshPersonaFromDb(): Promise<void> {
    if (this.closed) return;
    const sessionId = this.currentSessionId;
    try {
      const value = await runWithUserDb(this.deps.userId, () =>
        getLiveSessionPersona(sessionId, this.deps.userId),
      );
      this.currentPersona = value && value.length > 0 ? value : null;
      this.deps.send({
        type: 'persona-updated',
        sessionId,
        persona: this.currentPersona,
      });
    } catch (err) {
      log.warn(`refreshPersonaFromDb failed for ${sessionId}`, err);
    }
  }

  /**
   * Pause audio capture without tearing down the WS. While paused, all
   * incoming PCM chunks are dropped server-side (renderer also stops sending,
   * but defense-in-depth). Triggered by the user's mic-toggle button or
   * Cmd/Ctrl+M hotkey.
   */
  setAudioPaused(paused: boolean): void {
    if (this.audioPaused === paused) return;
    this.audioPaused = paused;
    this.deps.send({ type: 'audio-paused', paused });
  }

  /**
   * Renderer's voice-responses toggle. Turning it off cancels any in-flight
   * synthesis immediately so no stale audio chunks land after the click.
   */
  setTtsEnabled(enabled: boolean): void {
    if (this.ttsEnabled === enabled) return;
    this.ttsEnabled = enabled;
    if (!enabled) {
      this.activeTts?.cancel();
      this.activeTts = null;
    }
  }

  /**
   * Renderer's voice pick from the Deepgram entry in the model menu. Takes
   * effect on the NEXT turn — an in-flight reply keeps its voice.
   */
  setTtsVoice(voice: unknown): void {
    this.ttsVoice = sanitizeTtsVoice(voice);
  }

  /**
   * Barge-in: the user started talking over the assistant's voice. Kill the
   * active synthesis stream so no further audio chunks are produced — the
   * renderer has already cut local playback. TTS stays enabled; the next
   * turn speaks normally. The in-flight LLM generation is cut too: keeping it
   * running pinned the turn state machine in 'dispatching' for up to a full
   * 4096-token answer while the user's interrupting speech sat in the queue.
   */
  interruptTts(): void {
    // A barge-in refers to audio the user is hearing NOW. If a fresh turn is
    // already dispatching but has not produced a single token yet, that audio
    // belongs to the PREVIOUS answer (renderer barge-in detection lags the
    // transcript) — its streamer was already replaced at dispatch, and
    // touching the fresh turn would cancel the very question the user just
    // asked. Seen live: "What can you do?" dispatched, then killed 438ms in
    // by its own trailing barge-in signal.
    if (this.mode === 'dispatching' && !this.turnHasStreamed) return;
    this.activeTts?.cancel();
    this.activeTts = null;
    this.abortActiveTurn('barge-in');
  }

  /** Cut the in-flight turn's LLM streams. The partial answer stays in the
   *  bubble (marked interrupted); queued speech dispatches immediately after. */
  private abortActiveTurn(reason: string): void {
    if (!this.turnAbort) return;
    this.turnAbortedByUser = true;
    log.info(`[turn] aborting in-flight generation (${reason})`);
    try { this.turnAbort.abort(); } catch { /* ignore */ }
    this.turnAbort = null;
  }

  /**
   * Renderer typed text in the input pill and hit send. Treat it as a USER
   * turn that bypasses the quiet window — dispatch immediately. If a hint is
   * already streaming, it queues onto nextTurnQueue like any other transcript.
   */
  submitTextInput(text: string): void {
    if (this.closed) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    this.handleNewTranscript({ stream: 'mic', text: trimmed, endedAt: Date.now() });
    // Bypass the grace window — the user explicitly hit send, no need to
    // wait for VAD silence.
    if (this.mode === 'collecting') {
      this.clearGraceTimer();
      void this.dispatchCurrentTurn('manual');
    }
  }

  /** Tear down the current STT pair (if any) and bring up a fresh Deepgram pair. */
  private async bringUpStt(): Promise<void> {
    try { this.mic?.reset(); } catch { /* ignore */ }
    try { this.sys?.reset(); } catch { /* ignore */ }

    const apiKey = getProviderKey('deepgram', this.deps.userId);
    if (!apiKey) {
      throw makeError(
        'NO_KEY',
        'Add a Deepgram API key in Settings to use Live Assist.',
        { providerId: 'deepgram' },
      );
    }

    const onFatal = (err: Error) => {
      if (this.closed) return;
      const status = (err as any)?.httpStatus as number | undefined;
      if (status === 401 || status === 403) {
        log.warn(`Deepgram key rejected (HTTP ${status})`);
        this.sendError(makeError(
          'INVALID_KEY',
          'Your Deepgram key was rejected. Update it in Settings.',
          { providerId: 'deepgram' },
        ));
      } else {
        log.warn(`Deepgram fatal: ${err.message}`);
        this.sendError(makeError(
          'NETWORK',
          'Lost connection to Deepgram. Live Assist is paused.',
          { providerId: 'deepgram' },
        ));
      }
    };

    // Deepgram's edge occasionally refuses the first WS handshake on cold
    // routes — retry a couple of times before surfacing the network error to
    // the user. Auth failures (401/403) bail immediately since retrying a
    // rejected key never recovers.
    const MAX_ATTEMPTS = 3;
    const BACKOFF_MS = [500, 1500];
    let lastErr: unknown = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const mic = new StreamingDeepgramSession('mic', this.onTranscript, { apiKey, onFatal });
      const sys = new StreamingDeepgramSession('sys', this.onTranscript, { apiKey, onFatal });
      try {
        await Promise.all([mic.waitReady(), sys.waitReady()]);
        this.mic = mic;
        this.sys = sys;
        if (attempt > 1) log.info(`STT engine: deepgram (connected on attempt ${attempt})`);
        else log.info('STT engine: deepgram');
        return;
      } catch (err) {
        lastErr = err;
        try { mic.reset(); sys.reset(); } catch { /* ignore */ }
        const status = (err as { httpStatus?: number })?.httpStatus;
        if (status === 401 || status === 403) {
          throw makeError(
            'INVALID_KEY',
            'Your Deepgram key was rejected. Update it in Settings.',
            { providerId: 'deepgram', cause: err },
          );
        }
        if (attempt < MAX_ATTEMPTS) {
          log.warn(`Deepgram connect attempt ${attempt}/${MAX_ATTEMPTS} failed, retrying...`);
          await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS[attempt - 1] ?? 1500));
        }
      }
    }

    throw makeError(
      'NETWORK',
      'Could not reach Deepgram. Check your connection and try again.',
      { providerId: 'deepgram', cause: lastErr },
    );
  }

  async feedPcm(stream: 'mic' | 'sys', samples: Float32Array): Promise<void> {
    if (this.closed || this.audioPaused) return;
    const target = stream === 'mic' ? this.mic : this.sys;
    if (!target) return;
    try {
      await target.feed(samples);
    } catch (err) {
      log.warn(`feedPcm(${stream}) failed`, err);
    }
    // Run VAD in parallel with STT — Deepgram tells us *what* was said, VAD
    // tells us *when* sound is happening. The frontend needs the latter for
    // the listening glow, and the dispatcher uses it as the turn boundary.
    try {
      const vad = stream === 'mic' ? this.micVad : this.sysVad;
      const events = await vad.process(samples);
      for (const ev of events) {
        if (ev.kind === 'speech-start') this.handleVadStart(stream);
        else if (ev.kind === 'speech-end') this.handleVadEnd(stream);
      }
    } catch (err) {
      log.warn(`vad(${stream}) failed`, err);
    }
  }

  /** Per-stream speaking transitions; updates the aggregated vadActive flag
   *  and (re)arms the dispatch grace timer. */
  private handleVadStart(stream: 'mic' | 'sys'): void {
    if (stream === 'mic') this.micSpeaking = true;
    else this.sysSpeaking = true;
    // Any speech cancels a pending grace — the user (or system audio) is
    // still talking, so a turn isn't over yet.
    this.clearGraceTimer();
    this.publishVad();
  }

  private handleVadEnd(stream: 'mic' | 'sys'): void {
    if (stream === 'mic') this.micSpeaking = false;
    else this.sysSpeaking = false;
    // Flush Deepgram's buffer into a final transcript right away — the tight
    // dispatch grace window (200ms) depends on finals not trailing the silence.
    (stream === 'mic' ? this.mic : this.sys)?.finalize();
    this.publishVad();
    // Only consider the turn done when BOTH streams are silent. Otherwise a
    // sys-audio voiceover could trip dispatch while the user is still
    // answering them.
    if (!this.micSpeaking && !this.sysSpeaking) this.armGraceTimer();
  }

  private publishVad(): void {
    // During persona editing, the UI should read "paused" regardless of
    // actual mic activity — the agent isn't supposed to be hearing/seeing.
    // We still track vadActive internally so the state is correct when the
    // editor closes, but we don't publish speech signals to the renderer.
    const next = this.micSpeaking || this.sysSpeaking;
    if (next === this.vadActive) return;
    this.vadActive = next;
    if (this.personaEditing) return;
    this.deps.send({ type: 'vad', active: next });
  }

  private armGraceTimer(): void {
    if (this.closed) return;
    this.clearGraceTimer();
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      // Recheck — speech may have restarted between scheduling and firing.
      if (this.micSpeaking || this.sysSpeaking) return;
      if (this.mode !== 'collecting' || this.currentTurn.length === 0) return;
      void this.dispatchCurrentTurn('quiet-window');
    }, DISPATCH_GRACE_MS);
  }

  private clearGraceTimer(): void {
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
  }

  /**
   * Renderer tells us which provider the user has selected in normal-agent
   * mode. Resolver uses this as rule 3 fallback when no live-assist pref is
   * set. Idempotent — re-sending the same value is a no-op.
   */
  setMainAgentProvider(providerId?: string): void {
    if (this.mainAgentProviderHint === providerId) return;
    this.mainAgentProviderHint = providerId;
    this.publishResolved();
  }

  /**
   * Hotkey / button: dispatch immediately without waiting for the quiet window.
   * If a hint is already streaming, the manual trigger is ignored (the queue
   * would handle it anyway when the in-flight call finishes).
   */
  manualTrigger(): void {
    if (this.closed || this.mode === 'dispatching') return;
    if (this.currentTurn.length === 0) return;
    this.clearGraceTimer();
    void this.dispatchCurrentTurn('manual');
  }

  /** Re-resolve and inform the UI. Called whenever resolver inputs may have changed. */
  publishResolved(): void {
    const resolved = resolveProvider(this.deps.userId, {
      mainAgentProviderId: this.mainAgentProviderHint,
    });
    if (resolved instanceof LiveAssistError) {
      this.lastResolved = null;
      this.sendError(resolved);
      return;
    }
    this.lastResolved = resolved;
    this.deps.send({
      type: 'provider-resolved',
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      source: resolved.source,
    });
  }

  close(): void {
    if (this.closed) return;
    // Kick off profile extraction BEFORE flipping the closed flag so
    // lastResolved + history are still valid when we snapshot them.
    this.fireProfileExtraction();
    this.closed = true;
    this.clearGraceTimer();
    this.currentTurn = [];
    this.nextTurnQueue = [];
    this.mode = 'idle';
    this.frameStore.clear();
    this.activeTts?.cancel();
    this.activeTts = null;
    // Cut the in-flight turn: its cutoff timers stand down on the abort and nothing is reported after close.
    this.abortActiveTurn('session closed');
    // Unblock any in-flight frame waiter so its pipeline exits.
    for (const waiter of this.frameWaiters.values()) waiter(null);
    this.frameWaiters.clear();
    try { this.micVad.reset(); } catch { /* ignore */ }
    try { this.sysVad.reset(); } catch { /* ignore */ }
    this.micSpeaking = false;
    this.sysSpeaking = false;
    this.vadActive = false;
    this.mic?.reset();
    this.sys?.reset();
    // Best-effort drop of empty session row (fire-and-forget).
    void this.endActiveSession().catch(() => undefined);
  }

  /**
   * If the active session has zero turns persisted, drop it from the DB.
   * Idempotent — safe to call from newSession(), resumeSession(), close(),
   * and the WS close handler.
   */
  private async endActiveSession(): Promise<void> {
    const id = this.currentSessionId;
    const userId = this.deps.userId;
    try {
      await runWithUserDb(userId, () => { dropIfEmpty(id, userId); });
    } catch (err) {
      log.warn(`endActiveSession dropIfEmpty failed for ${id}`, err);
    }
  }

  private publishSessionReady(): void {
    this.deps.send({
      type: 'session-ready',
      sessionId: this.currentSessionId,
      title: null,
      messages: this.loadedHistory,
      persona: this.currentPersona,
    });
  }

  /**
   * Walk loadedHistory newest-to-oldest accumulating until ~2000 tokens worth
   * of characters (rough 4-chars-per-token approximation). The result is
   * returned in chronological order so the LLM reads it naturally.
   *
   * Each prior agent message gets the [AGENT] tag so the model can tell its
   * own past replies apart from the user's prior speech.
   */
  private buildPriorContextLines(): TranscriptLine[] {
    if (this.loadedHistory.length === 0) return [];
    const CHAR_BUDGET = 8_000; // ~2000 tokens
    const picked: LiveAssistMessage[] = [];
    let used = 0;
    for (let i = this.loadedHistory.length - 1; i >= 0; i--) {
      const msg = this.loadedHistory[i];
      const len = (msg.content || '').length + 16; // 16-char overhead for label
      if (used + len > CHAR_BUDGET) break;
      picked.unshift(msg);
      used += len;
    }
    return picked.map<TranscriptLine>((m) => ({
      // We fake the stream so the existing prompt formatter labels these
      // correctly: agent replies become [AGENT], user/other content uses sys.
      // Adapter prompts already format [USER] / [OTHER] from the stream tag.
      stream: m.role === 'agent' ? 'sys' : 'mic',
      text: m.role === 'agent' ? `[AGENT prior reply]: ${m.content}` : m.content,
      endedAt: new Date(m.timestamp).getTime(),
    }));
  }

  /**
   * Write the just-completed turn to SQLite and append it to in-memory
   * history. On the very first turn of a session, also kicks off a title
   * generation in the background.
   */
  private async persistTurnAndMaybeTitle(userText: string, agentText: string): Promise<void> {
    const sessionId = this.currentSessionId;
    const userId = this.deps.userId;
    try {
      await runWithUserDb(userId, () => persistTurn(sessionId, userId, userText, agentText));
    } catch (err) {
      log.warn(`persist turn failed for ${sessionId}`, err);
      return;
    }
    // Update in-memory history so the next dispatch's context builder sees it.
    const now = new Date().toISOString();
    this.loadedHistory.push(
      { id: `mem-${Date.now()}-u`, role: 'user', content: userText, timestamp: now },
      { id: `mem-${Date.now()}-a`, role: 'agent', content: agentText, timestamp: now },
    );
    if (!this.titleGenerated) {
      this.titleGenerated = true;
      this.fireTitleGeneration(sessionId, userId, userText).catch((err) => {
        log.warn(`title gen failed for ${sessionId}`, err);
      });
    }
  }

  private async fireTitleGeneration(sessionId: string, userId: string, userText: string): Promise<void> {
    // Strip the "[USER]: " / "[OTHER]: " prefixes before handing to the
    // title generator so it gets the raw conversational gist.
    const cleaned = userText.replace(/\[(USER|OTHER)\]:\s*/g, '').trim();
    const provider = this.lastResolved?.providerId;
    const title = await generateTitle(cleaned, userId, provider);
    if (!title) return;
    await runWithUserDb(userId, () => updateLiveSessionTitle(sessionId, title));
    if (!this.closed) {
      this.deps.send({ type: 'title-update', sessionId, title });
    }
  }

  /**
   * Renderer pushes a fresh screen frame whenever its perceptual hash differs
   * from the previously sent one. We just cache it; the next dispatch decides
   * whether to actually attach it to the LLM call.
   */
  ingestFrame(frame: CachedFrame): void {
    if (this.closed) return;
    // Persona editing: "cannot hear/see" — accept the frame so the cache
    // stays warm but don't ack it back to the UI (no "looking at screen"
    // pulse while composing a persona).
    const ok = this.frameStore.set(frame);
    if (!ok) {
      log.warn(`[frame] rejected - payload too large (${frame.jpegBase64.length} bytes)`);
      return;
    }
    if (this.personaEditing) return;
    this.deps.send({
      type: 'frame-ack',
      hash: frame.hash,
      ageMs: Date.now() - frame.capturedAt,
    });
  }

  // ── on-screen annotations ──

  // Pending client-frame waiters (verify composites + HD grounding frames),
  // keyed by `<kind>:<turnId>`. The renderer answers each request; a timeout
  // resolves null so a dead renderer can't hang the pipeline.
  private frameWaiters = new Map<string, (frame: ClientFrame | null) => void>();

  private resolveClientFrame(key: string, frame: ClientFrame | null): void {
    const waiter = this.frameWaiters.get(key);
    if (!waiter) return;
    this.frameWaiters.delete(key);
    waiter(frame);
  }

  /** WS handler: renderer answered a verify-request with a composited frame. */
  ingestVerifyFrame(turnId: string, jpegBase64: string, displayId?: string): void {
    const valid = typeof jpegBase64 === 'string' && jpegBase64.length > 100;
    this.resolveClientFrame(`v:${turnId}`, valid ? { jpegBase64, displayId } : null);
  }

  /** WS handler: renderer answered a ground-frame-request with a full-res capture. */
  ingestGroundFrame(turnId: string, jpegBase64: string, displayId?: string): void {
    const valid = typeof jpegBase64 === 'string' && jpegBase64.length > 100;
    this.resolveClientFrame(`g:${turnId}`, valid ? { jpegBase64, displayId } : null);
  }

  private waitForClientFrame(key: string, timeoutMs: number): Promise<ClientFrame | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.frameWaiters.delete(key);
        resolve(null);
      }, timeoutMs);
      this.frameWaiters.set(key, (frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
    });
  }

  /** Meter a grounding/verification call into the session + lifetime totals. */
  private addAnnotationCost(resolved: ResolvedProvider, usage: LlmUsage | null): void {
    if (!usage) return;
    const usd = costUsd(resolved, usage.inputTokens, usage.outputTokens);
    this.usdSession += usd;
    this.deps.send({ type: 'cost', usdSession: this.usdSession });
    try {
      recordLiveAssistHint(
        {
          modelId: resolved.modelId,
          providerId: resolved.providerId,
          costUsd: usd,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        },
        this.deps.userId,
      );
    } catch (err) {
      log.warn('failed to record annotation usage', err);
    }
  }

  /**
   * Execute a ```control block the conversational model emitted (Mac control:
   * open app / play / volume). parseControlBlock enforces the allowlist — an
   * empty parse means everything was rejected, which is silently a no-op so a
   * hallucinated block can't produce side effects or errors.
   */
  private async runControlBlock(turnId: string, content: string): Promise<void> {
    if (this.closed) return;
    const { commands, rejected } = parseControlBlock(content);
    // Allowlist refusals surface as failures - the model has already spoken a
    // confident "Saving your file", so a silent no-op would gaslight the user.
    for (const summary of rejected) {
      this.deps.send({ type: 'control-run', turnId, ok: false, summary: summary.slice(0, 120) });
    }
    if (commands.length === 0) return;
    try {
      const results = await runControlCommands(commands);
      for (const result of results) {
        this.deps.send({ type: 'control-run', turnId, ok: result.ok, summary: controlSummary(result.command).slice(0, 120) });
      }
    } catch (err) {
      log.warn('control block execution failed', err);
    }
  }

  // ── internals ──

  /**
   * Called on every transcript event. Routes the line into the right bucket
   * based on the state machine. Dispatch is no longer driven from here — VAD
   * speech-end + grace fires it (see armGraceTimer). This handler just
   * accumulates; if a late Deepgram finalization arrives during the grace
   * window it lands in the right turn without resetting the timer (because
   * VAD already saw silence).
   */
  private handleNewTranscript(line: TranscriptLine): void {
    if (this.closed) return;

    if (this.mode === 'dispatching') {
      // LLM is mid-stream — queue this for the next turn.
      this.nextTurnQueue.push(line);
      log.info(`[turn] queued during dispatch (queue size=${this.nextTurnQueue.length})`);
      // A MIC line mid-answer means the user is actively talking to us — cut
      // the in-flight generation so their follow-up dispatches now instead of
      // trailing an answer they have already moved past. Sys audio (a video,
      // another speaker) never interrupts.
      if (line.stream === 'mic') this.abortActiveTurn('user spoke mid-answer');
      return;
    }

    // Idle or collecting → it joins the current turn.
    this.currentTurn.push(line);
    this.mode = 'collecting';
    // Edge case: VAD missed the speech (very quiet audio) but Deepgram still
    // produced a transcript. Arm the grace timer here so the turn doesn't
    // sit in 'collecting' forever waiting for a VAD speech-end that won't
    // come.
    if (!this.micSpeaking && !this.sysSpeaking && !this.graceTimer) {
      this.armGraceTimer();
    }
  }

  /**
   * Move currentTurn into a local, switch to dispatching, and run the LLM.
   * On completion, if anything queued up while we were busy, recurse with
   * the queued lines as the next turn.
   */
  private async dispatchCurrentTurn(reason: TriggerReason | 'quiet-window'): Promise<void> {
    if (this.closed) return;
    // Persona-editor pause: keep the turn buffered but don't call the LLM.
    // When the user closes the editor (save or cancel), normal flow resumes
    // — any speech they made while editing still lands on their next turn.
    if (this.personaEditing) {
      log.info(`[dispatch] suppressed - persona editor is open`);
      this.mode = 'collecting';
      return;
    }
    const turn = this.currentTurn;
    this.currentTurn = [];
    this.mode = 'dispatching';

    // Re-resolve provider on every dispatch (cheap, picks up pref/key changes).
    this.publishResolved();
    if (!this.lastResolved) {
      log.warn(`[dispatch] skipped - no resolved provider`);
      this.mode = 'idle';
      return;
    }
    if (!isLiveAssistProvider(this.lastResolved.providerId)) {
      log.warn(`[dispatch] skipped - provider ${this.lastResolved.providerId} not supported`);
      this.mode = 'idle';
      return;
    }
    if (turn.length === 0) {
      log.warn(`[dispatch] skipped - empty turn`);
      this.maybeFlushQueueOrIdle();
      return;
    }

    const resolved = this.lastResolved;
    const triggerReason: TriggerReason = reason === 'quiet-window' ? 'sys-speech-end' : reason;

    // Visual context: Live Assist always attaches the latest cached frame
    // when one's available and not sensitive. The old regex gate
    // (VISUAL_REFERENCE_PATTERN) was too brittle — users phrase questions
    // without the magic keywords ("what about this part" with no "this" →
    // frame dropped), so the agent silently lost screen context. Letting
    // the LLM decide whether to use the frame is cheaper and more accurate
    // than guessing from keywords here. `looksVisual` is still computed so
    // the dispatch log keeps reporting whether the turn text *looked*
    // visual, purely for diagnostics.
    const turnText = turn.map((t) => t.text).join(' ');
    const looksVisual = VISUAL_REFERENCE_PATTERN.test(turnText);
    const cachedFrame = this.frameStore.get();
    const usedFrame = !!cachedFrame && !cachedFrame.sensitive;
    // Tier 1 gets the frame WITH any composited marks (so the model can talk
    // about its own drawings); the annotation planner + grounding get the
    // mark-free variant so the vision passes never ground onto old marks.
    const frameJpegBase64 = usedFrame ? cachedFrame!.jpegBase64 : undefined;
    const cleanFrameJpegBase64 = usedFrame ? (cachedFrame!.cleanJpegBase64 ?? cachedFrame!.jpegBase64) : undefined;

    // Conversation memory: prepend the most recent prior turns from this
    // session so follow-ups like "tell me more" / "what about that" make
    // sense. Walks newest-to-oldest until a soft 2000-token budget is hit.
    const priorContext = this.buildPriorContextLines();
    const transcriptsForLLM: TranscriptLine[] = [...priorContext, ...turn];

    log.info(`[dispatch] → ${resolved.providerId}/${resolved.modelId} reason=${reason} turn=${turn.length} prior=${priorContext.length} visual=${looksVisual} frame=${usedFrame ? 'attached' : 'no'}: ${turn.map(t => `[${t.stream}]${t.text.slice(0, 40)}`).join(' | ')}`);

    // Id ties this turn's annotation pipeline (grounding → draw → verify)
    // to its WS messages so a late verify-frame can't land on a newer turn.
    const turnId = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

    // Latency trace: end-of-speech → first token → answer, logged in `finally`
    // so every turn (success, empty, or error) reports its timing.
    const dispatchStartedAt = Date.now();
    const speechEndedAt = turn[turn.length - 1]?.endedAt ?? dispatchStartedAt;
    let firstTokenAt = 0;    // first raw token, even one swallowed by the fence
    let firstVisibleAt = 0;  // first token the user actually sees stream in

    // hint-start used to fire upfront, but with retries we don't want a
    // dangling streaming bubble if every attempt fails. Defer it until the
    // first successful token (or first usage event) actually shows up — by
    // then we're committed.
    this.deps.send({ type: 'status', state: 'thinking' });
    let hintStartSent = false;
    // Also called on the first reasoning delta (visible=false): the bubble opens showing "Thinking…".
    const sendHintStartOnce = (visible = true) => {
      if (visible && firstVisibleAt === 0) firstVisibleAt = Date.now();
      if (hintStartSent) return;
      hintStartSent = true;
      this.deps.send({
        type: 'hint-start',
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        source: resolved.source,
        triggerReason,
        usedFrame,
        turnId,
      });
    };

    // Grounding/verification default to a model picked for spatial accuracy
    // rather than the cheap conversational default — UNLESS the user
    // explicitly chose a model, in which case their choice is used for
    // everything, grounding included.
    const groundingResolved: ResolvedProvider = resolved.modelExplicit
      ? resolved
      : { ...resolved, modelId: LIVE_ASSIST_GROUNDING_MODEL[resolved.providerId] ?? resolved.modelId };

    // Two-tier split. This scope is Tier 1 — the conversational answer: it
    // streams text + voice IMMEDIATELY with no drawing responsibility, so the
    // reply starts fast. On-screen marks come from the Tier 2 planner
    // (runAnnotationTier), which runs in parallel and feeds `runner` — mark
    // generation never sits on the spoken answer's critical path.
    // textAccum: visible answer text, accumulated as it streams (used to pace
    // the guide cursor across the narration).
    let textAccum = '';

    let tts: TtsTurnStreamer | null = null;
    const feedVoice = (text: string) => { tts?.feed(text); };

    const runner = new AnnotationTurnRunner({
      turnId,
      frame: usedFrame ? cachedFrame! : null,
      groundingResolved,
      send: (msg) => this.deps.send(msg),
      waitForClientFrame: (key, timeoutMs) => this.waitForClientFrame(key, timeoutMs),
      addCost: (r, usage) => this.addAnnotationCost(r, usage),
      getNarration: () => textAccum,
      isClosed: () => this.closed,
      log: { info: (m) => log.info(m), warn: (m, e) => log.warn(m, e) },
    });

    // Tier 1's fence strips our block types out of the visible/spoken text.
    // ```control blocks execute here (Mac control is a Tier 1 responsibility);
    // stray ```annotate/```draw are swallowed — the runner is fed by Tier 2.
    let sawBlock = false; // a fenced block (e.g. ```control) is a deliberate reply with no visible text
    const fence = new StreamFenceFilter({
      onBlockStart: () => {},
      onBlock: (block) => {
        sawBlock = true;
        if (block.tag === 'control') void this.runControlBlock(turnId, block.content);
      },
    });

    // One abort handle covers both tiers — user speech mid-answer cancels the
    // whole turn's generation at once.
    const turnAbort = new AbortController();
    this.turnAbort = turnAbort;
    this.turnAbortedByUser = false;
    this.turnHasStreamed = false;

    // Tier 2 — fire the annotation planner in parallel. It feeds `runner` and
    // resolves with the blocks it emitted (for the history note). Grounding runs
    // fire-and-forget inside, so awaiting this never blocks on the vision passes.
    const annotationBlocks = this.runAnnotationTier({ turnId, turn, frameJpegBase64: cleanFrameJpegBase64, groundingResolved, runner, signal: turnAbort.signal });

    // Voice responses: sentence-stream the visible answer through Deepgram
    // Aura (same key STT already requires) so speech starts on the first
    // sentence. A previous turn's voice is cut — new answer wins.
    if (this.ttsEnabled) {
      const dgKey = getProviderKey('deepgram', this.deps.userId);
      if (dgKey) {
        this.activeTts?.cancel();
        tts = new TtsTurnStreamer({ apiKey: dgKey, turnId, voice: this.ttsVoice, send: (m) => this.deps.send(m) });
        this.activeTts = tts;
      }
    }

    let lastUsage: { inputTokens: number; outputTokens: number } | null = null;
    const freeTurn = isFreeTurn(resolved);
    const cutoffMs = freeTurn ? FIRST_DATA_CUTOFF_MS.free : FIRST_DATA_CUTOFF_MS.paid;
    let timedOut: 'first' | 'stall' | null = null;
    // Prompt (+ frame) at ~4 chars/token, for a turn cut before the provider's usage arrived.
    const estimateInputTokens = () => Math.ceil((buildSystemPrompt(this.currentPersona ?? undefined, this.userAbout ?? undefined).length
      + transcriptsForLLM.reduce((n, l) => n + l.text.length + 10, 0)) / 4) + (frameJpegBase64 ? FRAME_TOKENS_ESTIMATE : 0);
    const recordUsage = (usage: { inputTokens: number; outputTokens: number } | null): number => {
      const usd = usage ? costUsd(resolved, usage.inputTokens, usage.outputTokens) : 0;
      this.usdSession += usd;
      this.deps.send({ type: 'cost', usdSession: this.usdSession });
      // Lifetime totals for the Live Assist Usage tab. Best-effort — a write
      // failure here must not break the user-visible hint flow.
      try {
        recordLiveAssistHint(
          {
            modelId: resolved.modelId,
            providerId: resolved.providerId,
            costUsd: usd,
            inputTokens: usage?.inputTokens ?? 0,
            outputTokens: usage?.outputTokens ?? 0,
          },
          this.deps.userId,
        );
      } catch (recordErr) {
        log.warn('failed to record live-assist usage', recordErr);
      }
      return usd;
    };

    try {
      let stopReason = 'unknown';
      let attempt = 0;
      // A reply opening with [WALKTHROUGH] streams as a synced performance
      // ('guided' suppresses the live token/voice stream); everything else is
      // the live path. DORMANT — the active prompt never emits the sentinel.
      const markParser = new MarkStreamParser();
      const WALKTHROUGH_SENTINEL = '[WALKTHROUGH]';
      let guidedMode: 'undecided' | 'live' | 'guided' = 'undecided';
      let decideBuf = '';
      const timeoutError = () => makeError(
        'TIMEOUT',
        timedOut === 'stall'
          ? `${resolved.modelId} stopped responding. Try again or pick another model.`
          : `${resolved.modelId} didn't respond in ${cutoffMs / 1000}s${freeTurn ? ' — free models are often overloaded' : ''}. Try again or pick another model.`,
        { providerId: resolved.providerId },
      );
      // Retry loop wraps the whole stream call. We retry only BEFORE the first
      // chunk has been delivered — once tokens start streaming the user has
      // committed visual state to the UI and "retry" would mean duplicating
      // half the answer. Pre-token failures (the common network case during
      // connection establishment) retry silently up to MAX_RETRY_ATTEMPTS.
      // eslint-disable-next-line no-constant-condition
      while (true) {
        let streamingStarted = false;
        // The clock starts at request send. Aborting the turn cuts the request for real,
        // so a late answer can never render. User speech that already aborted the turn wins.
        let dataTimer: NodeJS.Timeout | null = null;
        const disarm = () => { if (dataTimer) { clearTimeout(dataTimer); dataTimer = null; } };
        const arm = (kind: 'first' | 'stall', ms: number) => {
          disarm();
          dataTimer = setTimeout(() => {
            if (turnAbort.signal.aborted) return;
            timedOut = kind;
            log.warn(`[dispatch] ${kind === 'first' ? 'no model data' : 'model stalled'} from ${resolved.providerId}/${resolved.modelId} for ${ms}ms - aborting`);
            turnAbort.abort();
          }, ms);
        };
        arm('first', cutoffMs);
        // Every content/reasoning delta resets the inactivity window.
        const gotData = () => arm('stall', FIRST_DATA_CUTOFF_MS.stall);
        try {
          for await (const chunk of streamHint(
            {
              providerId: resolved.providerId,
              modelId: resolved.modelId,
              apiKey: resolved.apiKey,
              // Prior turns (capped at ~2000 tokens) + the current turn's lines.
              // The LLM sees the conversation history so "tell me more" works,
              // but doesn't get a 30-second rolling buffer of stale audio.
              transcripts: transcriptsForLLM,
              triggerReason,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
              frameJpegBase64,
              customPersona: this.currentPersona ?? undefined,
              userAbout: this.userAbout ?? undefined,
              // Tier 1 is latency-critical conversation, not deep reasoning —
              // suppress thinking so the first token streams fast. Any heavier
              // visual reasoning lives in the parallel Tier 2 planner.
              minimizeLatency: true,
            },
            turnAbort.signal,
          )) {
            if (timedOut) break;
            if (chunk.type === 'alive') {
              // Paid: a real response is the sign of life; the stall window then caps silent thinking. Free: wait for data.
              if (!freeTurn) gotData();
            } else if (chunk.type === 'reasoning') {
              gotData();
              // Alive but still thinking: open the bubble so it reads "Thinking…", not stuck.
              sendHintStartOnce(false);
            } else if (chunk.type === 'token') {
              if (chunk.text.length === 0) continue;
              gotData();
              // Any token (even one swallowed by the fence filter) means the
              // stream committed — retrying now would duplicate output.
              streamingStarted = true;
              this.turnHasStreamed = true;
              if (firstTokenAt === 0) firstTokenAt = Date.now();

              if (guidedMode === 'undecided') {
                decideBuf += chunk.text;
                const lead = decideBuf.replace(/^\s+/, '');
                // Still possibly the sentinel (a few chars) → keep buffering.
                if (lead.length < WALKTHROUGH_SENTINEL.length && WALKTHROUGH_SENTINEL.startsWith(lead)) continue;
                // Maybe the deliberate no-reply "-": hold it so it never flashes in the bubble.
                if (lead.trimEnd() === '-') continue;
                if (lead.startsWith(WALKTHROUGH_SENTINEL)) {
                  guidedMode = 'guided';
                  textAccum += markParser.feed(lead.slice(WALKTHROUGH_SENTINEL.length));
                } else {
                  guidedMode = 'live';
                  const flushed = fence.feed(decideBuf);
                  if (flushed.length > 0) {
                    sendHintStartOnce();
                    textAccum += flushed;
                    this.deps.send({ type: 'hint-token', text: flushed });
                    feedVoice(flushed);
                  }
                }
                decideBuf = '';
                continue;
              }
              if (guidedMode === 'guided') {
                // Marks-only: accumulate narration + tags, nothing streams live.
                textAccum += markParser.feed(chunk.text);
                continue;
              }

              const visible = fence.feed(chunk.text);
              if (visible.length === 0) continue;
              sendHintStartOnce();
              textAccum += visible;
              this.deps.send({ type: 'hint-token', text: visible });
              feedVoice(visible);
            } else if (chunk.type === 'usage') {
              lastUsage = { inputTokens: chunk.inputTokens, outputTokens: chunk.outputTokens };
            } else if (chunk.type === 'done') {
              stopReason = chunk.stopReason;
            }
          }
          if (timedOut) throw timeoutError();
          // Successful completion — break out of the retry loop.
          break;
        } catch (innerErr) {
          disarm(); // before the retry wait, or it could fire mid-wait
          // A user-initiated abort must never enter the retry loop — the user
          // moved on; surface to the outer catch which handles it quietly.
          if (this.turnAbortedByUser) throw innerErr;
          // A cutoff ends the turn; its own message replaces whatever the abort raised.
          if (timedOut) throw timeoutError();
          // Free models fail fast: never retried, whatever the error.
          if (freeTurn) throw innerErr;
          // If the response had already started streaming, we can't safely
          // retry without duplicating output. Re-throw so the outer catch
          // surfaces a regular error to the user.
          if (streamingStarted) throw innerErr;

          const code = innerErr instanceof LiveAssistError ? innerErr.code : 'INTERNAL';
          if (!RETRYABLE_CODES.has(code)) throw innerErr;

          attempt++;
          if (attempt > MAX_RETRY_ATTEMPTS) {
            log.warn(`[dispatch] giving up after ${MAX_RETRY_ATTEMPTS} retry (last code=${code})`);
            // Final failure — drop any queued speech (option A: user's
            // choice) so they don't pile up turns the LLM can't answer.
            this.nextTurnQueue = [];
            // The provider's own error (redacted + capped by sendError) says why, not a generic text.
            throw innerErr;
          }

          log.info(`[dispatch] retrying ${attempt}/${MAX_RETRY_ATTEMPTS} after ${RETRY_WAIT_MS}ms (last code=${code})`);
          this.deps.send({
            type: 'retrying',
            attempt,
            maxAttempts: MAX_RETRY_ATTEMPTS,
            nextWaitMs: RETRY_WAIT_MS,
          });
          await sleep(RETRY_WAIT_MS);
          if (this.closed) throw makeError('CANCELLED', 'Session closed during retry.');
          // The user spoke during the wait: end the turn like any interruption, don't send the retry.
          if (turnAbort.signal.aborted) throw makeError('CANCELLED', 'Turn interrupted during retry.');
          // Re-resolve in case the user fixed something (added a key,
          // switched provider) while we were waiting.
          this.publishResolved();
        } finally {
          disarm();
        }
      }

      // Emit whatever the fence filter was still holding back (trailing text
      // or a suffix that looked like it might become a fence). flush() also
      // fires onBlock for an unterminated trailing block.
      const tail = fence.flush();
      if (tail.length > 0) {
        sendHintStartOnce();
        textAccum += tail;
        this.deps.send({ type: 'hint-token', text: tail });
        feedVoice(tail);
      }
      // Flush the last (possibly unterminated) sentence into synthesis — unless
      // the user cut the turn off, in which case nothing more should be spoken.
      if (this.turnAbortedByUser) tts?.cancel();
      else tts?.finish();

      // ── Synced walkthrough: ground the marks, synthesize per-segment audio,
      // and send the whole performance for the overlay to play in lockstep ──
      if (guidedMode === 'guided' && !this.closed) {
        textAccum += markParser.flush();
        const segs = markParser.getSegments();
        if (segs.length > 0) {
          // Show the narration in the bubble now; the walkthrough plays the
          // synced audio + marks once grounding/synthesis finish.
          sendHintStartOnce();
          if (textAccum.trim()) this.deps.send({ type: 'hint-token', text: textAccum });
          this.deps.send({ type: 'ground-frame-request', turnId });
          const hd = await this.waitForClientFrame(`g:${turnId}`, GROUND_FRAME_TIMEOUT_MS);
          const groundFrame = hd?.jpegBase64 ?? cleanFrameJpegBase64 ?? '';
          const timeline = groundFrame
            ? await buildWalkthroughTimeline(groundingResolved, groundFrame, segs)
            : { segments: segs.map((s) => ({ text: s.text, primitives: [] })), usage: null };
          this.addAnnotationCost(groundingResolved, timeline.usage);
          const dgKey = this.ttsEnabled ? getProviderKey('deepgram', this.deps.userId) : null;
          const audio = dgKey
            ? await synthesizeSegments(dgKey, this.ttsVoice, timeline.segments.map((s) => s.text))
            : timeline.segments.map(() => ({ audioBase64: '', mime: '', ms: 0 }));
          if (!this.closed) {
            this.deps.send({
              type: 'walkthrough',
              turnId,
              displayId: hd?.displayId,
              segments: timeline.segments.map((s, i) => ({
                text: s.text,
                primitives: s.primitives,
                audioBase64: audio[i]?.audioBase64 ?? '',
                mime: audio[i]?.mime ?? '',
                ms: audio[i]?.ms ?? 0,
              })),
            });
          }
        }
      }

      const trimmed = textAccum.trim();
      // Memory of what this turn drew. Appended to the persisted agent message
      // so follow-ups like "what's the purple rectangle?" resolve from history —
      // the visible text never described the drawing and the raw screen capture
      // can't see the (content-protected) overlay. The wait is BOUNDED: the
      // planner can stream seconds past the spoken answer, and holding the
      // turn open for it queued the user's next speech behind a finished
      // reply. Marks still draw either way; only the note is best-effort.
      const drawnBlocks = await Promise.race([
        annotationBlocks,
        sleep(ANNOTATION_NOTE_WAIT_MS).then(() => null),
      ]);
      const drawingNote = drawnBlocks && drawnBlocks.length > 0
        ? summarizeBlocksForHistory(drawnBlocks)
        : '';
      const userText = formatTurnLines(turn);
      if (trimmed.length === 0 || trimmed === '-') {
        const sentinel = trimmed === '-' || (guidedMode === 'undecided' && decideBuf.trim() === '-');
        log.info(`[dispatch] empty/sentinel response - suppressed${sentinel ? ' (sentinel)' : ''}`);
        // Only emit hint-end if we actually opened a hint (avoids creating
        // a phantom empty bubble when the model returned nothing without
        // having streamed anything).
        if (hintStartSent) {
          this.deps.send({
            type: 'hint-end',
            usd: 0,
            inputTokens: lastUsage?.inputTokens ?? 0,
            outputTokens: lastUsage?.outputTokens ?? 0,
            stopReason: 'EMPTY',
          });
        }
        // Drawing-only reply: no visible text, but the turn DID do something
        // — persist the note so the drawing survives in conversation memory.
        if (drawingNote) {
          await this.persistTurnAndMaybeTitle(userText, `[drew on screen: ${drawingNote}]`);
        } else if (!sentinel && !sawBlock && !this.turnAbortedByUser && drawnBlocks !== null && !runner.hasWork()) {
          // (drawnBlocks null = the planner is still running: its marks may yet be the reply.)
          // Nothing at all came back (e.g. a reasoning model spent its budget thinking): say so in the bubble.
          this.sendError(makeError('EMPTY_RESPONSE', EMPTY_REPLY_MESSAGE, { providerId: resolved.providerId }), true);
        }
      } else {
        // Speech mid-answer cuts the stream before its final usage chunk (OpenAI-compat and Gemini send
        // usage last) and the adapter returns quietly, so the turn read "0+0 tokens, $0" though the
        // prompt (and frame) was billed. Estimate it at ~4 chars/token instead.
        // Anthropic sends input usage up front (message_start) with output ~1, so a cut turn keeps the
        // real input but its output is estimated from the text that streamed.
        const estimated = this.turnAbortedByUser && !lastUsage?.inputTokens;
        const outputEstimate = Math.ceil(textAccum.length / 4);
        const usage = estimated
          ? { inputTokens: estimateInputTokens(), outputTokens: outputEstimate }
          : lastUsage && this.turnAbortedByUser
            ? { inputTokens: lastUsage.inputTokens, outputTokens: Math.max(lastUsage.outputTokens, outputEstimate) }
            : lastUsage;
        const usd = recordUsage(usage);
        log.info(`[dispatch] done${this.turnAbortedByUser ? ' (interrupted)' : ''} - ${textAccum.length} chars, ${usage?.inputTokens ?? 0}+${usage?.outputTokens ?? 0} tokens${estimated ? ' (estimated)' : ''}, $${usd.toFixed(5)}`);
        this.deps.send({
          type: 'hint-end',
          usd,
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          stopReason,
        });
        // Persist the turn (lazy-creates session row on first call) and feed
        // it back into in-memory history for future context builds. An aborted
        // turn keeps its partial answer, marked so history reads honestly.
        let agentText = drawingNote
          ? `${trimmed}\n[drew on screen: ${drawingNote}]`
          : trimmed;
        if (this.turnAbortedByUser) agentText += ' [interrupted]';
        await this.persistTurnAndMaybeTitle(userText, agentText);
      }
    } catch (err) {
      tts?.cancel();
      if (this.turnAbortedByUser) {
        // Barge-in / mid-answer speech: not an error. Keep the partial answer
        // on screen, close the bubble, persist what was said so history stays
        // coherent, and fall through to the queue flush in `finally`.
        log.info('[dispatch] turn aborted by user speech - partial answer kept');
        if (hintStartSent) {
          this.deps.send({ type: 'hint-end', usd: 0, inputTokens: 0, outputTokens: 0, stopReason: 'interrupted' });
        }
        const partial = textAccum.trim();
        if (partial) {
          try {
            await this.persistTurnAndMaybeTitle(formatTurnLines(turn), `${partial} [interrupted]`);
          } catch (persistErr) {
            log.warn('failed to persist interrupted turn', persistErr);
          }
        }
      } else if (err instanceof LiveAssistError) {
        // A paid request cut by a cutoff was still billed for its prompt (and frame): estimate it like an interruption.
        const usd = timedOut && !freeTurn
          ? recordUsage({
              inputTokens: lastUsage?.inputTokens || estimateInputTokens(),
              outputTokens: Math.max(lastUsage?.outputTokens ?? 0, Math.ceil(textAccum.length / 4)),
            })
          : 0;
        // A mid-stream failure must close the open bubble, or it streams forever.
        if (hintStartSent) {
          this.deps.send({ type: 'hint-end', usd, inputTokens: 0, outputTokens: 0, stopReason: 'error' });
        }
        // Surface the provider-side failure in logs so e.g. a 400/404 from
        // OpenAI shows up instead of silently being sent to the UI where
        // the renderer may suppress it.
        const causeRaw = typeof err.cause === 'string'
          ? err.cause
          : (() => { try { return JSON.stringify(err.cause); } catch { return String(err.cause); } })();
        const causeSnippet = redactKeys(String(causeRaw), this.deps.userId).slice(0, 500);
        log.warn(`hint dispatch ${resolved.providerId}/${resolved.modelId} → ${err.code}: ${redactKeys(err.message, this.deps.userId)} | cause=${causeSnippet}`);
        this.sendError(err, true);
      } else {
        if (hintStartSent) {
          this.deps.send({ type: 'hint-end', usd: 0, inputTokens: 0, outputTokens: 0, stopReason: 'error' });
        }
        log.warn('hint stream errored', err);
        this.sendError(makeError('INTERNAL', 'Hint failed to generate.', { cause: err }), true);
      }
    } finally {
      if (this.turnAbort === turnAbort) this.turnAbort = null;
      const abortedByUser = this.turnAbortedByUser;
      this.turnAbortedByUser = false;
      // Aborted before ANY answer text: the user's words were never addressed.
      // Put them back at the FRONT of the queue so the next dispatch answers
      // them together with the interrupting speech instead of dropping them.
      if (abortedByUser && textAccum.trim().length === 0) {
        this.nextTurnQueue.unshift(...turn);
      }
      if (!this.closed) this.deps.send({ type: 'status', state: 'listening' });
      // answer = end-of-speech → first visible token (the user-perceived wait);
      // ttft/ttvt are measured from dispatch so endpointing is broken out too.
      log.info(
        `[timing] turn=${turnId} endpointing=${dispatchStartedAt - speechEndedAt}ms ` +
        `ttft=${firstTokenAt > 0 ? firstTokenAt - dispatchStartedAt : -1}ms ` +
        `ttvt=${firstVisibleAt > 0 ? firstVisibleAt - dispatchStartedAt : -1}ms ` +
        `answer=${firstVisibleAt > 0 ? firstVisibleAt - speechEndedAt : -1}ms ` +
        `total=${Date.now() - dispatchStartedAt}ms`,
      );
      this.maybeFlushQueueOrIdle();
    }
  }

  /**
   * Tier 2 — the annotation planner. Runs in parallel with the conversational
   * answer: it sees the user's request + the screen and emits ONLY drawing
   * blocks (or nothing). Blocks feed the shared runner (grounding kicks off
   * mid-stream, verify after); grounding is fire-and-forget, so neither the
   * answer nor persistence waits on the vision passes. Resolves with the blocks
   * it produced, for the conversation-history drawing note.
   */
  private async runAnnotationTier(args: {
    turnId: string;
    turn: TranscriptLine[];
    frameJpegBase64: string | undefined;
    groundingResolved: ResolvedProvider;
    runner: AnnotationTurnRunner;
    /** Shared with Tier 1 — user speech mid-answer cancels the planner too. */
    signal: AbortSignal;
  }): Promise<DrawBlock[]> {
    const { turn, frameJpegBase64, groundingResolved, runner, signal } = args;
    // The planner can only mark what it can see — no frame, no marks.
    if (!frameJpegBase64 || this.closed) return [];
    const userText = formatTurnLines(turn);
    // Drawing is strictly opt-in: unless the turn explicitly asks for marks
    // (or to clear them), the planner never runs. Kills both the spurious
    // marks on ordinary turns and a whole LLM call per turn.
    if (!DRAW_INTENT_PATTERN.test(userText)) return [];

    const fence = new StreamFenceFilter({
      onBlockStart: (tag) => { if (tag === 'annotate') runner.prefetchGroundFrame(); },
      onBlock: (block) => runner.addBlock(block),
    });

    let usage: LlmUsage | null = null;
    try {
      for await (const chunk of streamHint(
        {
          providerId: groundingResolved.providerId,
          modelId: groundingResolved.modelId,
          apiKey: groundingResolved.apiKey,
          transcripts: [],
          triggerReason: 'manual',
          maxOutputTokens: ANNOTATION_PLAN_MAX_TOKENS,
          frameJpegBase64,
          systemPromptOverride: buildAnnotationPrompt(),
          rawUserText: userText,
          minimizeLatency: true,
        },
        signal,
      )) {
        // Planner emits only fenced blocks; any stray prose is stripped + dropped.
        if (chunk.type === 'token' && chunk.text.length > 0) fence.feed(chunk.text);
        else if (chunk.type === 'usage') usage = { inputTokens: chunk.inputTokens, outputTokens: chunk.outputTokens };
      }
      fence.flush();
    } catch (err) {
      log.warn('[annotate] planner failed', err);
      return fence.getBlocks();
    }
    this.addAnnotationCost(groundingResolved, usage);

    const blocks = fence.getBlocks();
    log.info(`[annotate] planner emitted ${blocks.length} block(s) via ${groundingResolved.modelId}`);
    if (runner.hasWork() && !this.closed) {
      void runner.finish().catch((err) => log.warn('[annotate] pipeline failed', err));
    }
    return blocks;
  }

  /**
   * Called after a dispatch completes. If anything queued up during the
   * call, those lines become the next turn and dispatch immediately. Otherwise
   * we go back to idle and wait for new speech.
   */
  private maybeFlushQueueOrIdle(): void {
    if (this.closed) return;
    if (this.nextTurnQueue.length > 0) {
      log.info(`[turn] flushing queued ${this.nextTurnQueue.length} line(s) as next turn`);
      // Move queue into currentTurn and dispatch immediately. We don't wait
      // for another quiet window because the queued speech already happened
      // — making the user wait again would feel sluggish.
      this.currentTurn = this.nextTurnQueue;
      this.nextTurnQueue = [];
      this.mode = 'dispatching';
      void this.dispatchCurrentTurn('quiet-window');
    } else {
      this.mode = 'idle';
    }
  }

  /** `turn`: this turn failed, so the overlay shows it in the answer bubble; session errors stay in the banner. */
  private sendError(err: LiveAssistError, turn = false): void {
    this.deps.send({
      type: 'error',
      ...(turn ? { turn: true } : {}),
      code: err.code,
      // The overlay is often on a shared screen and provider text can echo the request (Gemini's ?key=).
      message: redactKeys(err.message, this.deps.userId).slice(0, ERROR_DETAIL_MAX_CHARS),
      terminal: err.terminal,
      providerId: err.providerId,
      retryAfterMs: err.retryAfterMs,
    });
  }
}

export const warmUpLiveAssist = (): void => {
  warmUpVad();
  // Compile (or find cached) the Swift AX helper now — at first use it costs
  // up to 60s of `xcrun swiftc`, which used to land inside the first
  // annotated turn.
  prewarmAxHelper();
};
