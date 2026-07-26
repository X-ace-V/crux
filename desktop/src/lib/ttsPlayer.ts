// src/lib/ttsPlayer.ts
// Gapless playback queue for Live Assist voice responses. Audio chunks
// (one per sentence) arrive over the WS in spoken order; each is decoded and
// scheduled back-to-back on one AudioContext timeline so the reply sounds
// like continuous speech, with the first sentence playing while later ones
// are still being synthesized.
//
// onPlayingChange drives the echo guard: while we're speaking, the system-
// audio capture is muted so the assistant doesn't transcribe its own voice
// and answer itself.

const base64ToBytes = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

export class TtsPlayer {
  private ctx: AudioContext | null = null;
  private cursor = 0;            // timeline position for the next chunk
  private activeCount = 0;
  private playing = false;
  private generation = 0;        // bumped on stop() to drop in-flight decodes
  private sources = new Set<AudioBufferSourceNode>();

  /** Fires on speaking-state transitions (true while audio is audible). */
  onPlayingChange?: (playing: boolean) => void;

  async enqueue(audioBase64: string): Promise<void> {
    const gen = this.generation;
    try {
      const ctx = this.ensureCtx();
      const bytes = base64ToBytes(audioBase64);
      const buffer = await ctx.decodeAudioData(bytes.buffer as ArrayBuffer);
      if (gen !== this.generation) return; // stopped while decoding
      this.schedule(ctx, buffer);
    } catch {
      // Undecodable chunk — skip it; the next sentence still plays.
    }
  }

  /**
   * Raw linear16 PCM chunk (the streaming-TTS path) — no container, no async
   * decode, just Int16 → Float32 and straight onto the timeline. This is what
   * makes speech start within a frame of the first audio bytes arriving.
   */
  enqueuePcm(audioBase64: string, sampleRate: number): void {
    try {
      const ctx = this.ensureCtx(sampleRate);
      const bytes = base64ToBytes(audioBase64);
      const sampleCount = bytes.length >> 1;
      if (sampleCount === 0) return;
      const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
      const buffer = ctx.createBuffer(1, sampleCount, sampleRate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        channel[i] = view.getInt16(i * 2, true) / 32768;
      }
      this.schedule(ctx, buffer);
    } catch {
      // Malformed chunk — skip; the next frame still plays.
    }
  }

  private schedule(ctx: AudioContext, buffer: AudioBuffer): void {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const startAt = Math.max(this.cursor, ctx.currentTime + 0.04);
    this.cursor = startAt + buffer.duration;
    this.sources.add(src);
    this.activeCount++;
    this.updatePlaying();
    src.onended = () => {
      this.sources.delete(src);
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.updatePlaying();
    };
    src.start(startAt);
  }

  /** Cut playback instantly (toggle off, new answer, session stop). */
  stop(): void {
    this.generation++;
    for (const src of this.sources) {
      try { src.stop(); } catch { /* already ended */ }
    }
    this.sources.clear();
    this.activeCount = 0;
    this.cursor = 0;
    this.updatePlaying();
  }

  dispose(): void {
    this.stop();
    try { void this.ctx?.close(); } catch { /* ignore */ }
    this.ctx = null;
  }

  private ensureCtx(sampleRate?: number): AudioContext {
    // A context whose rate differs from the incoming PCM resamples each
    // scheduled buffer independently, and the per-chunk resampler resets are
    // audible as a rough, hoarse texture. Matching the context rate keeps one
    // continuous stream (the OS does any device-rate conversion statefully).
    const wrongRate = sampleRate !== undefined
      && this.ctx !== null
      && this.ctx.sampleRate !== sampleRate
      && this.activeCount === 0;
    if (!this.ctx || this.ctx.state === 'closed' || wrongRate) {
      if (wrongRate) { try { void this.ctx?.close(); } catch { /* ignore */ } }
      this.ctx = sampleRate !== undefined
        ? new AudioContext({ sampleRate })
        : new AudioContext();
      this.cursor = 0;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private updatePlaying(): void {
    const next = this.activeCount > 0;
    if (next === this.playing) return;
    this.playing = next;
    try { this.onPlayingChange?.(next); } catch { /* listener errors are not ours */ }
  }
}
