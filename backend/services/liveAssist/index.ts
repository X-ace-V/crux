// services/liveAssist/index.ts
// Public API + per-connection session manager for live-assist.
// Milestone A: audio → VAD → Whisper → transcript events. No LLM yet.
// Milestone B will plug the trigger engine + LLM client into the same session.

import { StreamingWhisperSession, type TranscriptEvent } from './streamingWhisper.js';
import { warmUpVad } from './vadWorker.js';
import { warmUpWhisper } from '../localWhisper.js';
import { createLogger } from '../../utils/logger.js';
import { LiveAssistError, makeError } from './errors.js';

const log = createLogger('LIVE-ASSIST');

export type LiveAssistOutbound =
  | { type: 'ready' }
  | { type: 'transcript'; stream: 'mic' | 'sys'; text: string; durationMs: number; endedAt: number }
  | { type: 'status'; state: 'listening' | 'thinking' | 'idle' }
  | { type: 'error'; code: string; message: string; terminal: boolean; providerId?: string; retryAfterMs?: number };

export interface LiveAssistSessionDeps {
  userId: string;
  send: (msg: LiveAssistOutbound) => void;
}

export class LiveAssistSession {
  private mic: StreamingWhisperSession;
  private sys: StreamingWhisperSession;
  private deps: LiveAssistSessionDeps;
  private closed = false;

  constructor(deps: LiveAssistSessionDeps) {
    this.deps = deps;
    const onTranscript = (ev: TranscriptEvent) => {
      if (this.closed) return;
      this.deps.send({
        type: 'transcript',
        stream: ev.stream,
        text: ev.text,
        durationMs: ev.durationMs,
        endedAt: ev.endedAt,
      });
    };
    this.mic = new StreamingWhisperSession('mic', onTranscript);
    this.sys = new StreamingWhisperSession('sys', onTranscript);
  }

  async start(): Promise<void> {
    try {
      await Promise.all([this.mic.waitReady(), this.sys.waitReady()]);
      this.deps.send({ type: 'ready' });
      this.deps.send({ type: 'status', state: 'listening' });
    } catch (err) {
      const e = err instanceof LiveAssistError
        ? err
        : makeError('WHISPER_LOAD_FAILED', 'Speech engine failed to start.', { cause: err });
      // Surface the underlying cause so we can debug model-load failures
      // (missing file, ONNX opset mismatch, wrong tensor shapes, etc.).
      const causeMsg = (e.cause as any)?.message || (e.cause as any)?.toString?.() || '';
      log.error(`session start failed [${e.code}] ${e.message}${causeMsg ? ' | cause: ' + causeMsg : ''}`, e.cause);
      this.sendError(e);
      throw e;
    }
  }

  /**
   * Feed PCM samples for a given stream. Samples are 16kHz mono Float32 in [-1, 1].
   * Always safe to call; errors are captured per-segment and never propagate.
   */
  async feedPcm(stream: 'mic' | 'sys', samples: Float32Array): Promise<void> {
    if (this.closed) return;
    const target = stream === 'mic' ? this.mic : this.sys;
    try {
      await target.feed(samples);
    } catch (err) {
      log.warn(`feedPcm(${stream}) failed`, err);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.mic.reset();
    this.sys.reset();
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
