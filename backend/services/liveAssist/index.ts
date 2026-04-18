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

const TRANSCRIPT_WINDOW_MS = 30_000;
const HINT_COOLDOWN_MS = 1_500;
const MAX_OUTPUT_TOKENS = 4096;
// Heuristic: tells "this looks like a question" so we can fire on mic-side
// utterances even without explicit punctuation. False positives are cheap;
// false negatives just mean the user has to use the hotkey. Tuned conservatively.
const QUESTION_PATTERN = /\?\s*$|^\s*(what|how|why|when|where|who|which|can|could|should|would|will|do|does|did|is|are|was|were|am|tell me|explain|describe|help me|any idea|any thoughts)\b/i;

export type LiveAssistOutbound =
  | { type: 'ready' }
  | { type: 'transcript'; stream: 'mic' | 'sys'; text: string; durationMs: number; endedAt: number }
  | { type: 'status'; state: 'listening' | 'thinking' | 'idle' }
  | { type: 'error'; code: string; message: string; terminal: boolean; providerId?: string; retryAfterMs?: number }
  | { type: 'provider-resolved'; providerId: string; modelId: string; source: string }
  | { type: 'stt-engine'; engine: SttEngineKind; reason?: 'pref' | 'auto' | 'fallback' }
  | { type: 'hint-start'; providerId: string; modelId: string; source: string; triggerReason: TriggerReason }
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

  // Trigger / hint state
  private transcripts: TranscriptLine[] = [];
  private mainAgentProviderHint: string | undefined;
  private lastResolved: ResolvedProvider | null = null;
  private lastFireAt = 0;
  private inflight: AbortController | null = null;
  private usdSession = 0;

  constructor(deps: LiveAssistSessionDeps) {
    this.deps = deps;
    this.onTranscript = (ev: TranscriptEvent) => {
      if (this.closed) return;
      // Forward raw transcript to UI (transcript view still useful).
      this.deps.send({
        type: 'transcript',
        stream: ev.stream,
        text: ev.text,
        durationMs: ev.durationMs,
        endedAt: ev.endedAt,
      });
      // Buffer it
      this.transcripts.push({ stream: ev.stream, text: ev.text, endedAt: ev.endedAt });
      this.trimTranscripts();
      // Auto-trigger on the pause that produced this transcript
      this.maybeAutoTrigger(ev);
    };

    // Initial pair will be replaced in start() based on resolved STT engine.
    // We default to Whisper here so the types are happy if anyone calls feedPcm
    // before start() (shouldn't, but defensive).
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

  /** Fire a hint right now regardless of triggers (manual hotkey / button). */
  async manualTrigger(): Promise<void> {
    await this.fireHint('manual');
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
    this.inflight?.abort();
    this.inflight = null;
    this.mic.reset();
    this.sys.reset();
  }

  // ── internals ──

  private trimTranscripts(): void {
    const cutoff = Date.now() - TRANSCRIPT_WINDOW_MS;
    while (this.transcripts.length > 0 && this.transcripts[0].endedAt < cutoff) {
      this.transcripts.shift();
    }
  }

  private maybeAutoTrigger(ev: TranscriptEvent): void {
    // Always fire on system-audio pauses (the other speaker just finished).
    // For user mic, gate on question-shaped utterances only — otherwise we'd
    // try to "answer" the user's own thinking-out-loud.
    let reason: TriggerReason | null = null;
    if (ev.stream === 'sys') {
      reason = 'sys-speech-end';
    } else if (QUESTION_PATTERN.test(ev.text)) {
      reason = 'mic-question';
    }
    if (!reason) {
      log.debug(`[trigger SKIP] stream=${ev.stream} (not a question) text="${ev.text.slice(0, 60)}"`);
      return;
    }
    log.info(`[trigger FIRE] reason=${reason} text="${ev.text.slice(0, 60)}"`);
    void this.fireHint(reason);
  }

  private async fireHint(reason: TriggerReason): Promise<void> {
    if (this.closed) {
      log.warn(`[fireHint] skipped — session closed`);
      return;
    }
    const now = Date.now();
    if (now - this.lastFireAt < HINT_COOLDOWN_MS) {
      log.info(`[fireHint] skipped — cooldown (${now - this.lastFireAt}ms < ${HINT_COOLDOWN_MS}ms)`);
      return;
    }

    // Cancel any in-flight hint — newer trigger wins.
    if (this.inflight) {
      this.inflight.abort();
      this.inflight = null;
    }

    // Re-resolve every fire — cheap (10s key cache) and lets us pick up
    // user pref / key changes mid-session.
    this.publishResolved();
    if (!this.lastResolved) {
      log.warn(`[fireHint] skipped — no resolved provider (NO_KEY?)`);
      return;
    }
    if (!isLiveAssistProvider(this.lastResolved.providerId)) {
      log.warn(`[fireHint] skipped — provider ${this.lastResolved.providerId} not supported`);
      return;
    }
    if (this.transcripts.length === 0) {
      log.warn(`[fireHint] skipped — empty transcript buffer`);
      return;
    }
    log.info(`[fireHint] → ${this.lastResolved.providerId}/${this.lastResolved.modelId} with ${this.transcripts.length} lines`);

    this.lastFireAt = now;
    const ac = new AbortController();
    this.inflight = ac;
    const resolved = this.lastResolved;

    this.deps.send({
      type: 'hint-start',
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      source: resolved.source,
      triggerReason: reason,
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
          transcripts: [...this.transcripts],
          triggerReason: reason,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        },
        ac.signal,
      )) {
        if (ac.signal.aborted) break;
        if (chunk.type === 'token') {
          textAccum += chunk.text;
          this.deps.send({ type: 'hint-token', text: chunk.text });
        } else if (chunk.type === 'usage') {
          lastUsage = { inputTokens: chunk.inputTokens, outputTokens: chunk.outputTokens };
        } else if (chunk.type === 'done') {
          stopReason = chunk.stopReason;
        }
      }

      // Truly empty responses + the "-" sentinel ("nothing to say") get suppressed.
      const trimmed = textAccum.trim();
      if (trimmed.length === 0 || trimmed === '-') {
        log.info(`[fireHint] empty/sentinel response — suppressed`);
        this.deps.send({ type: 'hint-end', usd: 0, inputTokens: lastUsage?.inputTokens ?? 0, outputTokens: lastUsage?.outputTokens ?? 0, stopReason: 'EMPTY' });
      } else {
        const usd = lastUsage ? estimateHintCostUsd(resolved.modelId, lastUsage.inputTokens, lastUsage.outputTokens) : 0;
        this.usdSession += usd;
        log.info(`[fireHint] done — ${textAccum.length} chars, ${lastUsage?.inputTokens ?? 0}+${lastUsage?.outputTokens ?? 0} tokens, $${usd.toFixed(5)}`);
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
      if (ac.signal.aborted) {
        // Cancelled by a newer trigger or session close — silent.
      } else if (err instanceof LiveAssistError) {
        this.sendError(err);
      } else {
        log.warn('hint stream errored', err);
        this.sendError(makeError('INTERNAL', 'Hint failed to generate.', { cause: err }));
      }
    } finally {
      if (this.inflight === ac) this.inflight = null;
      if (!this.closed) this.deps.send({ type: 'status', state: 'listening' });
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
