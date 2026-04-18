// src/workers/liveAssistPcmWorklet.js
// AudioWorkletProcessor: downsample incoming audio to 16kHz mono Int16 PCM
// and post 100ms chunks to the main thread.
//
// Imported via `new URL('./liveAssistPcmWorklet.js', import.meta.url)` so
// Vite bundles it as an asset and gives us a URL that works in both the dev
// server and the packaged file:// Electron build.

const TARGET_RATE = 16000;
const CHUNK_MS = 100;
const CHUNK_SAMPLES = (TARGET_RATE * CHUNK_MS) / 1000; // 1600 samples per chunk

class LiveAssistPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(CHUNK_SAMPLES);
    this.bufferFill = 0;
    this.resampleRatio = sampleRate / TARGET_RATE; // e.g. 48000/16000 = 3
    this.resampleAccumulator = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const channelCount = input.length;
    const length = input[0].length;
    if (length === 0) return true;

    const mono = new Float32Array(length);
    for (let ch = 0; ch < channelCount; ch++) {
      const data = input[ch];
      if (!data) continue;
      for (let i = 0; i < length; i++) mono[i] += data[i];
    }
    if (channelCount > 1) {
      for (let i = 0; i < length; i++) mono[i] /= channelCount;
    }

    const ratio = this.resampleRatio;
    let srcIdx = this.resampleAccumulator;
    while (srcIdx < length) {
      const i0 = Math.floor(srcIdx);
      const i1 = Math.min(i0 + 1, length - 1);
      const frac = srcIdx - i0;
      const sample = mono[i0] * (1 - frac) + mono[i1] * frac;
      this.buffer[this.bufferFill++] = sample;
      srcIdx += ratio;
      if (this.bufferFill === CHUNK_SAMPLES) {
        const int16 = new Int16Array(CHUNK_SAMPLES);
        for (let i = 0; i < CHUNK_SAMPLES; i++) {
          const s = Math.max(-1, Math.min(1, this.buffer[i]));
          int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        this.port.postMessage(int16.buffer, [int16.buffer]);
        this.buffer = new Float32Array(CHUNK_SAMPLES);
        this.bufferFill = 0;
      }
    }
    this.resampleAccumulator = srcIdx - length;
    return true;
  }
}

registerProcessor('live-assist-pcm', LiveAssistPcmProcessor);
