// services/liveAssist/streamingDeepgram.ts
// Deepgram streaming STT adapter. Drop-in replacement for StreamingWhisperSession:
// same constructor signature, same OnTranscript callback shape. The session
// manager picks this when the user has a Deepgram API key (and hasn't disabled
// it via prefs).
//
// Why no client-side VAD here: Deepgram's `endpointing` + `utterance_end_ms`
// parameters make the server emit a final transcript automatically when the
// speaker pauses. We just feed PCM in and emit transcripts out.
//
// Wire format:
//   - Connect: wss://api.deepgram.com/v1/listen?<params>
//   - Auth: Authorization: Token <apiKey> header at handshake
//   - Send: raw 16-bit LE PCM @ 16kHz mono as binary frames
//   - Receive: JSON messages with type "Results", "UtteranceEnd", "Metadata", etc.
//   - Close: send {"type":"CloseStream"} or just close the WS

import { WebSocket } from 'ws';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LIVE-DEEPGRAM');

export interface TranscriptEvent {
  /** Which stream produced this — 'mic' is USER, 'sys' is OTHER (system audio). */
  stream: 'mic' | 'sys';
  text: string;
  /** Milliseconds of audio that produced this transcript. */
  durationMs: number;
  /** Monotonic timestamp when segment ended, for ordering across streams. */
  endedAt: number;
  /** Partial (still-being-spoken) hypothesis — UI feedback only, never buffered for dispatch. */
  interim?: boolean;
}

export type OnTranscript = (ev: TranscriptEvent) => void;

const SAMPLE_RATE = 16_000;
const ENDPOINT = 'wss://api.deepgram.com/v1/listen';
// Deepgram closes the socket with code 1011 after ~10s of no audio or text
// frames. Send a KeepAlive well under that so paused sessions (Cmd+M) don't
// drop the connection. Keepalives are documented as the supported way to
// hold an idle stream open.
const KEEPALIVE_INTERVAL_MS = 7_000;

// Tuned for live-assist conversation. nova-3 = newest general model, best
// accuracy/latency tradeoff. endpointing=300 + utterance_end_ms=1000 ≈
// our turn-ending timing.
//
// Deepgram quirks worth knowing:
//   - `vad_events=true` REQUIRES `interim_results=true` — the API returns
//     HTTP 400 if you set one without the other. We don't use vad_events
//     anyway (utterance_end + endpointing give us turn boundaries), so we
//     just leave it off.
//   - `utterance_end_ms` requires `interim_results=true` too. Same reason.
//     We rely on `endpointing` alone for finals on the silence boundary.
const DEFAULT_PARAMS = (): Record<string, string> => ({
  model: 'nova-3',
  encoding: 'linear16',
  sample_rate: String(SAMPLE_RATE),
  channels: '1',
  punctuate: 'true',
  smart_format: 'true',
  // Interims drive the live "understood so far" line in the pill — the user
  // SEES comprehension while still talking. Dispatch still keys off finals +
  // VAD, so premature finals only split text, never fire an early turn.
  interim_results: 'true',
  // Endpointing is the silence gap after which Deepgram finalizes a transcript.
  // With interims on, an early final costs nothing (text just splits), so 300ms
  // is safe again and finals land well inside the dispatcher's window (VAD
  // silence 550 + grace 350 = 900ms).
  endpointing: '300',
});

const buildUrl = (extra?: Record<string, string>): string => {
  const params = { ...DEFAULT_PARAMS(), ...(extra ?? {}) };
  const qs = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `${ENDPOINT}?${qs}`;
};

// Common Whisper-style hallucinations; reused so the UI experience matches.
const HALLUCINATION_PATTERNS: RegExp[] = [
  /^(thanks? (for|to) watching)\.?$/i,
  /^(thank you|thanks)\.?$/i,
  /^(bye|goodbye)\.?$/i,
];

const isLikelyHallucination = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  return HALLUCINATION_PATTERNS.some((p) => p.test(trimmed));
};

export interface DeepgramSessionOpts {
  apiKey: string;
  /** Called once when the underlying socket experiences an unrecoverable error. */
  onFatal?: (err: Error) => void;
}

/**
 * Per-stream Deepgram session. Open one for mic + one for sys (matches the
 * dual StreamingWhisperSession setup). PCM is buffered briefly while the WS
 * is connecting; once open we forward chunks immediately.
 */
export class StreamingDeepgramSession {
  private stream: 'mic' | 'sys';
  private onTranscript: OnTranscript;
  private apiKey: string;
  private onFatal?: (err: Error) => void;

  private ws: WebSocket | null = null;
  private ready: Promise<void>;
  private pending: Buffer[] = [];
  private startedAtMs = 0;
  private closed = false;
  private keepaliveTimer: NodeJS.Timeout | null = null;

  constructor(stream: 'mic' | 'sys', onTranscript: OnTranscript, opts: DeepgramSessionOpts) {
    this.stream = stream;
    this.onTranscript = onTranscript;
    this.apiKey = opts.apiKey;
    this.onFatal = opts.onFatal;
    this.ready = this.openSocket();
  }

  async waitReady(): Promise<void> {
    await this.ready;
  }

  /**
   * Feed Float32 16kHz mono samples. We convert to Int16 LE and ship as a
   * binary WS frame. While the socket is still connecting, samples are
   * buffered in `pending` and flushed on open.
   */
  async feed(samples: Float32Array): Promise<void> {
    if (this.closed) return;
    const int16 = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const buf = Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength);

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(buf); } catch (err) { log.warn(`[${this.stream}] send failed`, err); }
      return;
    }
    // Connecting — buffer briefly so we don't lose the first words.
    this.pending.push(buf);
    if (this.pending.length > 200) this.pending.shift();
  }

  /** Ask Deepgram to flush all buffered audio as a final transcript NOW.
   *  Sent on VAD speech-end: the dispatcher's shortened grace window counts on
   *  the final landing right away instead of trailing by endpointing lag. */
  finalize(): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type: 'Finalize' }));
    } catch (err) {
      log.warn(`[${this.stream}] finalize send failed`, err);
    }
  }

  reset(): void {
    this.closed = true;
    this.stopKeepalive();
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(JSON.stringify({ type: 'CloseStream' })); } catch { /* ignore */ }
      }
      this.ws?.close();
    } catch { /* ignore */ }
    this.ws = null;
    this.pending = [];
  }

  private startKeepalive(): void {
    this.stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      try {
        this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
      } catch (err) {
        log.warn(`[${this.stream}] keepalive send failed`, err);
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  // ── internals ──

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = buildUrl();
      this.startedAtMs = Date.now();
      log.info(`[${this.stream}] connecting → ${url}`);
      const ws = new WebSocket(url, {
        headers: { Authorization: `Token ${this.apiKey}` },
        // 15s handshake timeout — Deepgram is fast; longer waits indicate trouble.
        handshakeTimeout: 15_000,
      });
      this.ws = ws;

      ws.on('open', () => {
        log.info(`[${this.stream}] connected in ${Date.now() - this.startedAtMs}ms`);
        // Flush anything buffered during connect
        for (const buf of this.pending) {
          try { ws.send(buf); } catch { /* ignore */ }
        }
        this.pending = [];
        this.startKeepalive();
        resolve();
      });

      ws.on('message', (raw: Buffer) => {
        if (this.closed) return;
        let msg: any;
        try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'Results') {
          const isFinal = msg.is_final === true || msg.speech_final === true;
          const alt = msg.channel?.alternatives?.[0];
          const text = (alt?.transcript || '').trim();
          if (!text || isLikelyHallucination(text)) return;
          if (!isFinal) {
            this.onTranscript({ stream: this.stream, text, durationMs: 0, endedAt: Date.now(), interim: true });
            return;
          }
          // Deepgram gives us word timings; we approximate duration from the
          // last word's `end` minus the first's `start`, falling back to 0.
          const words = alt.words ?? [];
          const first = words[0]?.start ?? 0;
          const last = words[words.length - 1]?.end ?? first;
          const durationMs = Math.max(0, Math.round((last - first) * 1000));
          this.onTranscript({
            stream: this.stream,
            text,
            durationMs,
            endedAt: Date.now(),
          });
        } else if (msg.type === 'UtteranceEnd') {
          // We emit transcripts on Results.is_final, so UtteranceEnd is
          // informational. Could be used as a turn-boundary signal in B2.
        } else if (msg.type === 'Error' || msg.error) {
          log.warn(`[${this.stream}] Deepgram error message:`, msg);
          this.onFatal?.(new Error(msg.message || 'Deepgram returned an error'));
        }
      });

      ws.on('close', (code: number, reason: Buffer) => {
        const r = reason?.toString?.('utf8') || '';
        log.info(`[${this.stream}] closed (code=${code} reason="${r}")`);
        this.stopKeepalive();
        if (this.closed) return;
        // Surface unexpected close so the session can decide what to do (today
        // it just emits a NETWORK error; Deepgram is the only STT engine).
        if (code !== 1000 && code !== 1005) {
          this.onFatal?.(new Error(`Deepgram WS closed unexpectedly (${code} ${r})`));
        }
      });

      ws.on('unexpected-response', (_req, res) => {
        // The `ws` library raises this when the upgrade handshake gets a
        // non-101 HTTP response. We pull the response body so 400s (bad
        // params) are debuggable and tag the error with the status so the
        // caller can map 401/403 → INVALID_KEY.
        const status = res?.statusCode ?? 0;
        let body = '';
        res.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
        res.on('end', () => {
          log.warn(`[${this.stream}] handshake rejected: HTTP ${status} body=${body.slice(0, 400)}`);
          const tagged: Error & { httpStatus?: number } = new Error(
            `Deepgram handshake HTTP ${status}${body ? ': ' + body.slice(0, 200) : ''}`,
          );
          tagged.httpStatus = status;
          if (this.closed) return;
          try { reject(tagged); } catch { /* may already be settled */ }
          this.onFatal?.(tagged);
        });
      });

      ws.on('error', (err: Error) => {
        log.warn(`[${this.stream}] socket error`, err);
        if (this.closed) return;
        // Try to extract an HTTP status from the message (older ws versions
        // emit "Unexpected server response: 401" without unexpected-response).
        const m = (err as Error).message?.match(/Unexpected server response:\s*(\d{3})/i);
        if (m) (err as any).httpStatus = parseInt(m[1], 10);
        try { reject(err); } catch { /* may already be settled */ }
        this.onFatal?.(err);
      });
    });
  }
}
