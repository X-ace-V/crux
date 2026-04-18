// services/liveAssist/streamingWhisper.ts
// VAD-gated streaming Whisper wrapper. Accumulates 16kHz Float32 samples while
// the caller-provided VAD reports speech, and flushes to the existing
// localWhisper.transcribeLocal() pipeline when a speech segment ends.
//
// Each StreamingWhisperSession is single-speaker (one stream = mic OR system).
// For dual-stream live-assist we instantiate two sessions, one per stream.

import { transcribeLocal } from '../localWhisper.js';
import { VadSession, type VadFrameEvent } from './vadWorker.js';
import { createLogger } from '../../utils/logger.js';
import { makeError } from './errors.js';

const log = createLogger('LIVE-WHISPER');

const SAMPLE_RATE = 16_000;
const MIN_SEGMENT_SAMPLES = 0.3 * SAMPLE_RATE;   // ignore utterances < 300ms
const MAX_SEGMENT_SAMPLES = 30 * SAMPLE_RATE;    // hard cap (matches whisper-tiny practical window)

// Common whisper.cpp / whisper-tiny hallucinations on silence or noise. We drop
// any transcript that matches one of these after trimming — known false output
// from Whisper family models (well-documented community knowledge).
const HALLUCINATION_PATTERNS: RegExp[] = [
  /^(thanks? (for|to) watching)\.?$/i,
  /^(thank you|thanks)\.?$/i,
  /^(you)\.?$/i,
  /^(bye|goodbye)\.?$/i,
  /^(silence)\.?$/i,
  /^\.\.?\.?$/,
  /^\[.*\]$/,   // bracketed meta like "[MUSIC]"
];

const isLikelyHallucination = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (trimmed.length <= 3) return true;
  return HALLUCINATION_PATTERNS.some((p) => p.test(trimmed));
};

// Float32 PCM → 16-bit PCM WAV buffer. transcribeLocal() expects a WAV Buffer.
const encodeWav = (samples: Float32Array): Buffer => {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(s < 0 ? s * 0x8000 : s * 0x7fff, 44 + i * 2);
  }
  return buffer;
};

export interface TranscriptEvent {
  /** Which stream produced this — 'mic' is USER, 'sys' is OTHER (system audio). */
  stream: 'mic' | 'sys';
  text: string;
  /** Milliseconds of audio that produced this transcript. */
  durationMs: number;
  /** Monotonic timestamp when segment ended, for ordering across streams. */
  endedAt: number;
}

export type OnTranscript = (ev: TranscriptEvent) => void;

/**
 * One VAD + buffer per stream. Feed samples in; get TranscriptEvent callbacks
 * when complete speech segments are recognized. Never throws for per-segment
 * failures — just logs and drops the bad segment so the session keeps running.
 */
export class StreamingWhisperSession {
  private vad: VadSession;
  private buffer: Float32Array[] = [];
  private bufferSamples = 0;
  private capturing = false;
  private stream: 'mic' | 'sys';
  private onTranscript: OnTranscript;
  // Serialize per-stream so concurrent feed() calls can't race the VAD
  // state tensor or the running-buffer append.
  private queue: Promise<void> = Promise.resolve();

  constructor(stream: 'mic' | 'sys', onTranscript: OnTranscript) {
    this.stream = stream;
    this.onTranscript = onTranscript;
    this.vad = new VadSession();
  }

  async waitReady(): Promise<void> {
    await this.vad.waitReady();
  }

  feed(samples: Float32Array): Promise<void> {
    // Returning the queue tail lets callers await drainage if they need to,
    // but they usually fire-and-forget. The internal chain guarantees ordered
    // processing regardless.
    this.queue = this.queue.then(() => this.feedInternal(samples)).catch((err) => {
      log.warn(`[${this.stream}] feed crashed, dropping chunk`, err);
    });
    return this.queue;
  }

  private async feedInternal(samples: Float32Array): Promise<void> {
    let events: VadFrameEvent[];
    try {
      events = await this.vad.process(samples);
    } catch (err) {
      log.warn(`[${this.stream}] VAD failed; reset & drop`, err);
      this.vad.reset();
      this.buffer = [];
      this.bufferSamples = 0;
      this.capturing = false;
      return;
    }

    // We always append the incoming samples; VAD decides when we've accumulated
    // a complete segment. We only buffer during speech (speaking flag).
    if (this.capturing) {
      this.buffer.push(samples);
      this.bufferSamples += samples.length;
      if (this.bufferSamples >= MAX_SEGMENT_SAMPLES) {
        await this.flushSegment();
      }
    }

    for (const ev of events) {
      if (ev.kind === 'speech-start' && !this.capturing) {
        this.capturing = true;
        // Include the samples that triggered speech-start (already appended above
        // if capturing was already true; we missed the first chunk so keep a
        // small tail from the current samples to avoid cutting the first word).
        this.buffer = [samples.slice(Math.max(0, samples.length - Math.floor(0.2 * SAMPLE_RATE)))];
        this.bufferSamples = this.buffer[0].length;
      } else if (ev.kind === 'speech-end' && this.capturing) {
        await this.flushSegment();
      }
    }
  }

  private async flushSegment(): Promise<void> {
    const samples = this.concat();
    this.buffer = [];
    this.bufferSamples = 0;
    this.capturing = false;
    if (samples.length < MIN_SEGMENT_SAMPLES) return;

    const durationMs = Math.round((samples.length / SAMPLE_RATE) * 1000);
    try {
      const wav = encodeWav(samples);
      const text = await transcribeLocal(wav);
      if (!text || isLikelyHallucination(text)) {
        log.debug(`[${this.stream}] dropped hallucination or empty: "${text}"`);
        return;
      }
      this.onTranscript({
        stream: this.stream,
        text,
        durationMs,
        endedAt: Date.now(),
      });
    } catch (err) {
      // Never bubble — session must keep going even if one segment fails.
      log.warn(`[${this.stream}] transcription failed, dropping segment`, err);
    }
  }

  private concat(): Float32Array {
    if (this.buffer.length === 0) return new Float32Array(0);
    if (this.buffer.length === 1) return this.buffer[0];
    const total = new Float32Array(this.bufferSamples);
    let off = 0;
    for (const part of this.buffer) {
      total.set(part, off);
      off += part.length;
    }
    return total;
  }

  reset(): void {
    this.vad.reset();
    this.buffer = [];
    this.bufferSamples = 0;
    this.capturing = false;
  }
}

// Re-export for callers that want to construct errors in the same style.
export { makeError };
