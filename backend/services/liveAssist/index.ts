// services/liveAssist/index.ts
// Per-connection session manager. Owns:
//   - dual StreamingWhisperSessions (mic + sys)
//   - rolling transcript buffer (last 30s)
//   - main-agent provider hint (set by renderer at session start)
//   - active hint AbortController (newer trigger cancels older one)
//   - pause-based trigger logic with cooldown + mic-side question gate
//   - cumulative cost meter

import { StreamingWhisperSession, type TranscriptEvent, type OnTranscript } from './streamingWhisper.js';
import { StreamingDeepgramSession } from './streamingDeepgram.js';
import { warmUpVad } from './vadWorker.js';
import { warmUpWhisper } from '../localWhisper.js';
import { getProviderKey } from '../storage/apiKeys.js';
import { readUserLiveAssistPrefs } from './userPrefs.js';
import { FrameStore, type CachedFrame } from './frameStore.js';
import { createLogger } from '../../utils/logger.js';
import { LiveAssistError, makeError } from './errors.js';
import {
  resolveProvider,
  streamHint,
  estimateHintCostUsd,
  type ResolvedProvider,
} from './llm/index.js';
import { isLiveAssistProvider } from './llm/types.js';
import type { TriggerReason, TranscriptLine } from './llm/types.js';

// "Visual" turn detection: words/phrases that suggest the user is asking
// about something on their screen. When the current turn matches, we attach
// the latest cached frame to the LLM call.
const VISUAL_REFERENCE_PATTERN = /\b(this|that|these|those|here|screen|page|tab|window|see|look|show|shown|displayed|visible|on (?:my|the) (?:screen|display|monitor)|what(?:'s| is) (?:on|in) (?:my|the)|what am i (?:looking at|seeing)|read|reading|open|highlighted|error|exception|stack ?trace|code|button|menu|dialog|popup|image|picture|chart|graph|diagram|table|form|field|video|webpage|document)\b/i;

/**
 * Minimal subset of what we need from any STT engine. Both
 * StreamingWhisperSession and StreamingDeepgramSession satisfy this so the
 * session manager can pick one or the other and swap mid-session on failure.
 */
interface SttEngine {
  waitReady(): Promise<void>;
  feed(samples: Float32Array): Promise<void>;
  reset(): void;
}

type SttEngineKind = 'whisper' | 'deepgram';

const log = createLogger('LIVE-ASSIST');

const MAX_OUTPUT_TOKENS = 4096;
// Quiet window across BOTH streams that defines a "turn" boundary. After this
// many ms of no new speech-end events, the accumulated transcripts get
// dispatched as one turn to the LLM. 500ms keeps responses snappy (~900ms
// total to first token) while still grouping most sentence-internal pauses.
// If a turn occasionally splits across a long "um..." pause, the queue
// catches the second half and dispatches it immediately as the next turn —
// no harm done, just one extra LLM call.
const QUIET_WINDOW_MS = 500;

export type LiveAssistOutbound =
  | { type: 'ready' }
  | { type: 'transcript'; stream: 'mic' | 'sys'; text: string; durationMs: number; endedAt: number }
  | { type: 'status'; state: 'listening' | 'thinking' | 'idle' }
  | { type: 'error'; code: string; message: string; terminal: boolean; providerId?: string; retryAfterMs?: number }
  | { type: 'provider-resolved'; providerId: string; modelId: string; source: string }
  | { type: 'stt-engine'; engine: SttEngineKind; reason?: 'pref' | 'auto' | 'fallback' }
  | { type: 'frame-ack'; hash: string; ageMs: number }
  | { type: 'hint-start'; providerId: string; modelId: string; source: string; triggerReason: TriggerReason; usedFrame: boolean }
  | { type: 'hint-token'; text: string }
  | { type: 'hint-end'; usd: number; inputTokens: number; outputTokens: number; stopReason: string }
  | { type: 'cost'; usdSession: number };

export interface LiveAssistSessionDeps {
  userId: string;
  send: (msg: LiveAssistOutbound) => void;
}

export class LiveAssistSession {
  private mic: SttEngine;
  private sys: SttEngine;
  private engine: SttEngineKind = 'whisper';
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

  // Turn-based dispatch state machine.
  //   - 'idle'        : no speech accumulated, no LLM call running.
  //   - 'collecting'  : at least one transcript in currentTurn, waiting for
  //                     the quiet window to elapse before dispatching.
  //   - 'dispatching' : LLM call in flight. New transcripts go into
  //                     nextTurnQueue and are dispatched the moment the
  //                     current call finishes.
  // This kills the bug where the LLM was answering an older question while
  // the visible user bubble showed a newer one — the LLM now ONLY sees the
  // transcripts of the turn it's being asked to respond to.
  private mode: 'idle' | 'collecting' | 'dispatching' = 'idle';
  private currentTurn: TranscriptLine[] = [];
  private nextTurnQueue: TranscriptLine[] = [];
  private quietTimer: NodeJS.Timeout | null = null;

  constructor(deps: LiveAssistSessionDeps) {
    this.deps = deps;
    this.onTranscript = (ev: TranscriptEvent) => {
      if (this.closed) return;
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

    // Initial pair will be replaced in start() based on resolved STT engine.
    this.mic = new StreamingWhisperSession('mic', this.onTranscript);
    this.sys = new StreamingWhisperSession('sys', this.onTranscript);
  }

  async start(): Promise<void> {
    // Resolve which STT engine to use BEFORE creating the per-stream sessions.
    const { engine, reason } = this.resolveStt();
    await this.bringUpStt(engine, reason);
    try {
      this.deps.send({ type: 'ready' });
      this.deps.send({ type: 'status', state: 'listening' });
      this.publishResolved();
    } catch (err) {
      const e = err instanceof LiveAssistError
        ? err
        : makeError('INTERNAL', 'Live Assist failed to publish ready state.', { cause: err });
      this.sendError(e);
      throw e;
    }
  }

  /**
   * Decides which STT to use based on (deepgram key present) AND the user's
   * useDeepgram pref tri-state.
   *   pref true   + key → deepgram
   *   pref undef  + key → deepgram (auto)
   *   pref false        → whisper
   *   no key            → whisper
   */
  private resolveStt(): { engine: SttEngineKind; reason: 'pref' | 'auto' | 'fallback' } {
    const prefs = readUserLiveAssistPrefs(this.deps.userId) ?? {};
    const dgKey = getProviderKey('deepgram', this.deps.userId);
    if (!dgKey) return { engine: 'whisper', reason: 'auto' };
    if (prefs.useDeepgram === false) return { engine: 'whisper', reason: 'pref' };
    return { engine: 'deepgram', reason: prefs.useDeepgram === true ? 'pref' : 'auto' };
  }

  /** Tear down the current STT pair (if any) and bring up a fresh one. */
  private async bringUpStt(
    engine: SttEngineKind,
    reason: 'pref' | 'auto' | 'fallback',
  ): Promise<void> {
    // Tear down whatever's running.
    try { this.mic?.reset(); } catch { /* ignore */ }
    try { this.sys?.reset(); } catch { /* ignore */ }

    if (engine === 'deepgram') {
      const apiKey = getProviderKey('deepgram', this.deps.userId);
      if (!apiKey) {
        log.warn('Deepgram requested but no key present — falling back to Whisper');
        return this.bringUpStt('whisper', 'fallback');
      }
      const onFatal = (err: Error) => {
        if (this.closed) return;
        if (this.engine !== 'deepgram') return; // already switched
        // Map HTTP-401/403 (revoked/wrong key) → INVALID_KEY so the toast
        // points the user at Settings instead of saying "unavailable".
        const status = (err as any)?.httpStatus as number | undefined;
        if (status === 401 || status === 403) {
          log.warn(`Deepgram key rejected (HTTP ${status}) — falling back to Whisper`);
          this.sendError(makeError('INVALID_KEY', 'Your Deepgram key was rejected. Switched to Whisper — update the key in Settings.', { providerId: 'deepgram' }));
        } else {
          log.warn(`Deepgram fatal — falling back to Whisper: ${err.message}`);
          this.sendError(makeError('NETWORK', 'Deepgram unavailable, switched to Whisper.', { providerId: 'deepgram' }));
        }
        void this.bringUpStt('whisper', 'fallback');
      };
      const mic = new StreamingDeepgramSession('mic', this.onTranscript, { apiKey, onFatal });
      const sys = new StreamingDeepgramSession('sys', this.onTranscript, { apiKey, onFatal });
      try {
        await Promise.all([mic.waitReady(), sys.waitReady()]);
      } catch (err) {
        log.warn(`Deepgram could not connect, falling back to Whisper: ${(err as Error).message}`);
        try { mic.reset(); sys.reset(); } catch { /* ignore */ }
        this.sendError(makeError('NETWORK', 'Deepgram unavailable, switched to Whisper.', { providerId: 'deepgram' }));
        return this.bringUpStt('whisper', 'fallback');
      }
      this.mic = mic;
      this.sys = sys;
      this.engine = 'deepgram';
      this.deps.send({ type: 'stt-engine', engine: 'deepgram', reason });
      log.info(`STT engine: deepgram (${reason})`);
      return;
    }

    // Whisper
    const mic = new StreamingWhisperSession('mic', this.onTranscript);
    const sys = new StreamingWhisperSession('sys', this.onTranscript);
    try {
      await Promise.all([mic.waitReady(), sys.waitReady()]);
    } catch (err) {
      const e = err instanceof LiveAssistError
        ? err
        : makeError('WHISPER_LOAD_FAILED', 'Speech engine failed to start.', { cause: err });
      this.sendError(e);
      throw e;
    }
    this.mic = mic;
    this.sys = sys;
    this.engine = 'whisper';
    this.deps.send({ type: 'stt-engine', engine: 'whisper', reason });
    log.info(`STT engine: whisper (${reason})`);
  }

  /**
   * Live-switch the STT engine without restarting the session. Called by the
   * WS handler when the user toggles useDeepgram in the live-assist menu.
   */
  async setSttPreference(useDeepgram: boolean | undefined): Promise<void> {
    if (this.closed) return;
    const target = this.resolveStt();
    if (target.engine === this.engine) return; // already on the right one
    log.info(`STT switching ${this.engine} → ${target.engine} (pref change)`);
    await this.bringUpStt(target.engine, target.reason);
  }

  async feedPcm(stream: 'mic' | 'sys', samples: Float32Array): Promise<void> {
    if (this.closed) return;
    const target = stream === 'mic' ? this.mic : this.sys;
    try {
      await target.feed(samples);
    } catch (err) {
      log.warn(`feedPcm(${stream}) failed`, err);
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
    this.clearQuietTimer();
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
    this.closed = true;
    this.clearQuietTimer();
    this.currentTurn = [];
    this.nextTurnQueue = [];
    this.mode = 'idle';
    this.frameStore.clear();
    this.mic.reset();
    this.sys.reset();
  }

  /**
   * Renderer pushes a fresh screen frame whenever its perceptual hash differs
   * from the previously sent one. We just cache it; the next dispatch decides
   * whether to actually attach it to the LLM call.
   */
  ingestFrame(frame: CachedFrame): void {
    if (this.closed) return;
    const ok = this.frameStore.set(frame);
    if (!ok) {
      log.warn(`[frame] rejected — payload too large (${frame.jpegBase64.length} bytes)`);
      return;
    }
    this.deps.send({
      type: 'frame-ack',
      hash: frame.hash,
      ageMs: Date.now() - frame.capturedAt,
    });
  }

  // ── internals ──

  private clearQuietTimer(): void {
    if (this.quietTimer) {
      clearTimeout(this.quietTimer);
      this.quietTimer = null;
    }
  }

  /**
   * Called on every transcript event. Routes the line into the right bucket
   * based on the state machine, then either starts/restarts the quiet timer
   * (collecting) or just appends to the queue (dispatching).
   */
  private handleNewTranscript(line: TranscriptLine): void {
    if (this.closed) return;

    if (this.mode === 'dispatching') {
      // LLM is mid-stream — queue this for the next turn.
      this.nextTurnQueue.push(line);
      log.info(`[turn] queued during dispatch (queue size=${this.nextTurnQueue.length})`);
      return;
    }

    // Idle or collecting → it joins the current turn.
    this.currentTurn.push(line);
    this.mode = 'collecting';
    // Reset the quiet window — every new utterance pushes the dispatch out
    // by another QUIET_WINDOW_MS so adjacent thoughts merge into one turn.
    this.clearQuietTimer();
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      if (this.mode !== 'collecting' || this.currentTurn.length === 0) return;
      void this.dispatchCurrentTurn('quiet-window');
    }, QUIET_WINDOW_MS);
  }

  /**
   * Move currentTurn into a local, switch to dispatching, and run the LLM.
   * On completion, if anything queued up while we were busy, recurse with
   * the queued lines as the next turn.
   */
  private async dispatchCurrentTurn(reason: TriggerReason | 'quiet-window'): Promise<void> {
    if (this.closed) return;
    const turn = this.currentTurn;
    this.currentTurn = [];
    this.mode = 'dispatching';

    // Re-resolve provider on every dispatch (cheap, picks up pref/key changes).
    this.publishResolved();
    if (!this.lastResolved) {
      log.warn(`[dispatch] skipped — no resolved provider`);
      this.mode = 'idle';
      return;
    }
    if (!isLiveAssistProvider(this.lastResolved.providerId)) {
      log.warn(`[dispatch] skipped — provider ${this.lastResolved.providerId} not supported`);
      this.mode = 'idle';
      return;
    }
    if (turn.length === 0) {
      log.warn(`[dispatch] skipped — empty turn`);
      this.maybeFlushQueueOrIdle();
      return;
    }

    const resolved = this.lastResolved;
    const triggerReason: TriggerReason = reason === 'quiet-window' ? 'sys-speech-end' : reason;

    // Visual context: if the current turn references the screen, attach the
    // latest cached frame. Sensitive frames (flagged by the renderer) are
    // never attached even if the turn asks about the screen.
    const turnText = turn.map((t) => t.text).join(' ');
    const looksVisual = VISUAL_REFERENCE_PATTERN.test(turnText);
    const cachedFrame = looksVisual ? this.frameStore.get() : null;
    const usedFrame = !!cachedFrame && !cachedFrame.sensitive;
    const frameJpegBase64 = usedFrame ? cachedFrame!.jpegBase64 : undefined;

    log.info(`[dispatch] → ${resolved.providerId}/${resolved.modelId} reason=${reason} turn=${turn.length} lines visual=${looksVisual} frame=${usedFrame ? 'attached' : 'no'}: ${turn.map(t => `[${t.stream}]${t.text.slice(0, 40)}`).join(' | ')}`);

    this.deps.send({
      type: 'hint-start',
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      source: resolved.source,
      triggerReason,
      usedFrame,
    });
    this.deps.send({ type: 'status', state: 'thinking' });

    try {
      let lastUsage: { inputTokens: number; outputTokens: number } | null = null;
      let stopReason = 'unknown';
      let textAccum = '';
      for await (const chunk of streamHint(
        {
          providerId: resolved.providerId,
          modelId: resolved.modelId,
          apiKey: resolved.apiKey,
          // KEY FIX: only the current turn's transcripts. The LLM no longer
          // sees a 30-second rolling window of stale questions, so it can't
          // answer something other than what was just asked.
          transcripts: turn,
          triggerReason,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          frameJpegBase64,
        },
        // No abort controller — turns run to completion. New speech queues.
        new AbortController().signal,
      )) {
        if (chunk.type === 'token') {
          textAccum += chunk.text;
          this.deps.send({ type: 'hint-token', text: chunk.text });
        } else if (chunk.type === 'usage') {
          lastUsage = { inputTokens: chunk.inputTokens, outputTokens: chunk.outputTokens };
        } else if (chunk.type === 'done') {
          stopReason = chunk.stopReason;
        }
      }

      const trimmed = textAccum.trim();
      if (trimmed.length === 0 || trimmed === '-') {
        log.info(`[dispatch] empty/sentinel response — suppressed`);
        this.deps.send({
          type: 'hint-end',
          usd: 0,
          inputTokens: lastUsage?.inputTokens ?? 0,
          outputTokens: lastUsage?.outputTokens ?? 0,
          stopReason: 'EMPTY',
        });
      } else {
        const usd = lastUsage
          ? estimateHintCostUsd(resolved.modelId, lastUsage.inputTokens, lastUsage.outputTokens)
          : 0;
        this.usdSession += usd;
        log.info(`[dispatch] done — ${textAccum.length} chars, ${lastUsage?.inputTokens ?? 0}+${lastUsage?.outputTokens ?? 0} tokens, $${usd.toFixed(5)}`);
        this.deps.send({
          type: 'hint-end',
          usd,
          inputTokens: lastUsage?.inputTokens ?? 0,
          outputTokens: lastUsage?.outputTokens ?? 0,
          stopReason,
        });
        this.deps.send({ type: 'cost', usdSession: this.usdSession });
      }
    } catch (err) {
      if (err instanceof LiveAssistError) {
        this.sendError(err);
      } else {
        log.warn('hint stream errored', err);
        this.sendError(makeError('INTERNAL', 'Hint failed to generate.', { cause: err }));
      }
    } finally {
      if (!this.closed) this.deps.send({ type: 'status', state: 'listening' });
      this.maybeFlushQueueOrIdle();
    }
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

  private sendError(err: LiveAssistError): void {
    this.deps.send({
      type: 'error',
      code: err.code,
      message: err.message,
      terminal: err.terminal,
      providerId: err.providerId,
      retryAfterMs: err.retryAfterMs,
    });
  }
}

export const warmUpLiveAssist = (): void => {
  warmUpVad();
  warmUpWhisper();
};
