// services/liveAssist/vadWorker.ts
// Simple energy-based Voice Activity Detector. No ML, no native deps.
//
// We used to load Silero VAD via onnxruntime-node directly, but running
// alongside @huggingface/transformers (which vendors its own ORT build)
// triggered ABI mismatches that crashed the backend with Windows
// Access Violations (exit code 0xC0000005) during InferenceSession.create.
//
// The energy VAD uses short-time RMS + a hysteresis state machine. It's
// measurably less accurate than Silero on noisy inputs (will false-trigger
// on loud background sounds, may clip the trailing edge of soft words) but
// it's good enough for turn detection on normal meeting/interview audio.
// Swap back to Silero once we've resolved the ORT dependency mess (probably
// by using @huggingface/transformers' pipeline() for VAD too, so both
// models share the same vendored ORT).

import { createLogger } from '../../utils/logger.js';

const log = createLogger('VAD');

const SAMPLE_RATE = 16_000;
// 32ms windows keep our event cadence compatible with the original Silero
// implementation — callers don't need to know we swapped models.
export const VAD_WINDOW_SAMPLES = 512;
export const VAD_WINDOW_MS = (VAD_WINDOW_SAMPLES / SAMPLE_RATE) * 1000;

// Tuned empirically against mic + loopback audio at normal conversation levels.
// RMS above `SPEECH_ENERGY` = speech; below `SILENCE_ENERGY` = silence;
// in between = hysteresis (hold current state). Values are pre-normalized
// (samples are already Float32 in [-1, 1]).
const SPEECH_ENERGY = 0.015;
const SILENCE_ENERGY = 0.006;

const MIN_SPEECH_MS = 200;
const MIN_SILENCE_TO_END_MS = 700;
const MAX_SEGMENT_MS = 30_000;

export const warmUpVad = (): void => {
  log.info('Using energy-based VAD (no ML model)');
};

export interface VadFrameEvent {
  kind: 'silence' | 'speech-start' | 'speech-continue' | 'speech-end';
  segmentMs?: number;
  /** RMS energy of the current window, useful for tuning/debugging. */
  prob: number;
}

const computeRms = (samples: Float32Array): number => {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
};

export class VadSession {
  private inBuffer: Float32Array = new Float32Array(0);
  private speaking = false;
  private silenceMs = 0;
  private speechMs = 0;
  private segmentStartMs = 0;
  private elapsedMs = 0;

  async waitReady(): Promise<void> {
    // No model to load. Return immediately.
  }

  async process(samples: Float32Array): Promise<VadFrameEvent[]> {
    const merged = new Float32Array(this.inBuffer.length + samples.length);
    merged.set(this.inBuffer, 0);
    merged.set(samples, this.inBuffer.length);

    const events: VadFrameEvent[] = [];
    let offset = 0;

    while (merged.length - offset >= VAD_WINDOW_SAMPLES) {
      const window = merged.subarray(offset, offset + VAD_WINDOW_SAMPLES);
      offset += VAD_WINDOW_SAMPLES;

      const rms = computeRms(window);
      this.elapsedMs += VAD_WINDOW_MS;

      if (!this.speaking) {
        if (rms >= SPEECH_ENERGY) {
          this.speechMs += VAD_WINDOW_MS;
          if (this.speechMs >= MIN_SPEECH_MS) {
            this.speaking = true;
            this.silenceMs = 0;
            this.segmentStartMs = this.elapsedMs - this.speechMs;
            events.push({ kind: 'speech-start', prob: rms });
          }
        } else {
          this.speechMs = 0;
          events.push({ kind: 'silence', prob: rms });
        }
      } else {
        if (rms < SILENCE_ENERGY) {
          this.silenceMs += VAD_WINDOW_MS;
          if (this.silenceMs >= MIN_SILENCE_TO_END_MS) {
            const segMs = this.elapsedMs - this.segmentStartMs - this.silenceMs;
            this.speaking = false;
            this.speechMs = 0;
            this.silenceMs = 0;
            events.push({ kind: 'speech-end', segmentMs: Math.max(segMs, MIN_SPEECH_MS), prob: rms });
          } else {
            events.push({ kind: 'speech-continue', prob: rms });
          }
        } else {
          this.silenceMs = 0;
          events.push({ kind: 'speech-continue', prob: rms });
          const segMs = this.elapsedMs - this.segmentStartMs;
          if (segMs >= MAX_SEGMENT_MS) {
            events.push({ kind: 'speech-end', segmentMs: segMs, prob: rms });
            this.segmentStartMs = this.elapsedMs;
          }
        }
      }
    }

    this.inBuffer = offset < merged.length ? merged.subarray(offset).slice() : new Float32Array(0);
    return events;
  }

  reset(): void {
    this.inBuffer = new Float32Array(0);
    this.speaking = false;
    this.silenceMs = 0;
    this.speechMs = 0;
    this.segmentStartMs = 0;
    this.elapsedMs = 0;
  }
}
