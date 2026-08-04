// services/liveAssist/tts/streamer.ts
// Per-turn text-to-speech streamer over Deepgram Aura's STREAMING WebSocket
// (same API key Live Assist already requires for STT). Built for real-time
// feel:
//   - the WS handshake starts at dispatch time, overlapping the LLM's
//     time-to-first-token
//   - text is pushed as it streams; the FIRST audible chunk is cut at the
//     first clause boundary (comma/colon) so speech starts on the opening
//     words, not after a full sentence
//   - audio comes back as raw linear16 PCM frames which we forward
//     immediately — the renderer schedules them gaplessly with zero decode
//     latency (no container to parse)
//
// Wire: send {"type":"Speak","text":...} / {"type":"Flush"} / {"type":"Close"};
// receive binary PCM frames + JSON control messages.

import { WebSocket } from 'ws';
import { createLogger } from '../../../utils/logger.js';

const log = createLogger('LIVE-TTS');

/** Default Aura-2 voice when the user hasn't picked one in the voice menu. */
export const DEFAULT_TTS_VOICE = 'aura-2-thalia-en';
// Renderer sends voices from a fixed catalog; this is the server-side
// defense so an arbitrary WS payload can't smuggle URL params.
const VOICE_PATTERN = /^aura-2-[a-z]+-[a-z]{2}$/;
export const sanitizeTtsVoice = (voice: unknown): string =>
  typeof voice === 'string' && VOICE_PATTERN.test(voice) ? voice : DEFAULT_TTS_VOICE;
// 48k matches the renderer's output-device rate, so Web Audio never resamples
// per-chunk (independent per-buffer resampling is audible as a rough/hoarse
// texture at chunk boundaries).
const SAMPLE_RATE = 48_000;
const wsUrlFor = (voice: string): string =>
  `wss://api.deepgram.com/v1/speak?model=${encodeURIComponent(voice)}&encoding=linear16&sample_rate=${SAMPLE_RATE}`;
/** Renderer switches to raw-PCM scheduling when it sees this mime. */
export const TTS_PCM_MIME = `audio/pcm16;rate=${SAMPLE_RATE}`;
// Force a chunk boundary on pathological run-on text (Aura caps at 2000).
const MAX_SENTENCE_CHARS = 600;
// Safety net: kill a socket the server never closed after finish().
const CLOSE_SAFETY_MS = 30_000;

export type TtsOutbound =
  | { type: 'tts-chunk'; turnId: string; seq: number; audioBase64: string; mime: string }
  | { type: 'tts-end'; turnId: string };

export interface TtsTurnStreamerDeps {
  apiKey: string;
  turnId: string;
  /** Aura voice model id; falls back to DEFAULT_TTS_VOICE when invalid/absent. */
  voice?: string;
  send: (msg: TtsOutbound) => void;
}

/**
 * Make markdown listenable: drop syntax, keep words. Code is unreadable
 * aloud — fenced blocks are skipped upstream (see feed); inline code keeps
 * its content without the backticks.
 */
export const sanitizeForSpeech = (raw: string): string => {
  const text = raw
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')     // links → label
    .replace(/`([^`]*)`/g, '$1')                   // inline code → content
    // LaTeX/math markup the model sometimes emits — speak the meaning, never
    // the symbols (otherwise the voice reads "dollar c caret two dollar").
    .replace(/\\text\s*\{([^}]*)\}/g, '$1')        // \text{ ft } → ft
    .replace(/\^\s*2\b/g, ' squared')              // c^2 → c squared
    .replace(/\^\s*3\b/g, ' cubed')                // c^3 → c cubed
    .replace(/\\times/g, ' times ')                // \times → times
    .replace(/\\[a-zA-Z]+/g, ' ')                  // drop remaining \commands
    .replace(/[$_^{}\\]/g, ' ')                    // leftover math punctuation
    .replace(/[*~#>|]/g, ' ')                      // md decoration
    .replace(/^\s*[-•]\s+/gm, ' ')                 // list bullets
    .replace(/\s+/g, ' ')
    .trim();
  // Nothing pronounceable left ("-" sentinel, bare punctuation) → skip.
  if (!/[\p{L}\p{N}]/u.test(text)) return '';
  return text;
};

export class TtsTurnStreamer {
  private deps: TtsTurnStreamerDeps;
  private ws: WebSocket;
  private wsOpen = false;
  /** JSON payloads queued while the handshake is still in flight. */
  private outbox: string[] = [];
  private buf = '';
  private seq = 0;
  private cancelled = false;
  private finishing = false;
  private firstChunkSent = false;
  private inCodeFence = false;
  private safetyTimer: NodeJS.Timeout | null = null;
  /** Odd trailing byte held back so forwarded PCM never splits an int16 sample. */
  private pcmCarry: Buffer | null = null;

  constructor(deps: TtsTurnStreamerDeps) {
    this.deps = deps;
    // Connect immediately — the handshake overlaps the LLM's first tokens.
    this.ws = new WebSocket(wsUrlFor(sanitizeTtsVoice(deps.voice)), {
      headers: { Authorization: `Token ${deps.apiKey}` },
    });
    this.ws.on('open', () => {
      this.wsOpen = true;
      for (const payload of this.outbox) {
        try { this.ws.send(payload); } catch { /* closing */ }
      }
      this.outbox = [];
    });
    this.ws.on('message', (data, isBinary) => {
      if (this.cancelled) return;
      if (!isBinary) {
        // JSON control messages (Metadata / Flushed / Warning).
        try {
          const msg = JSON.parse(data.toString());
          if (msg?.type === 'Warning' || msg?.type === 'Error') {
            log.warn(`speak ws ${msg.type}: ${JSON.stringify(msg).slice(0, 200)}`);
          }
        } catch { /* ignore */ }
        return;
      }
      let buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      if (this.pcmCarry) {
        buf = Buffer.concat([this.pcmCarry, buf]);
        this.pcmCarry = null;
      }
      // A frame split mid-sample would byte-shift everything after it into
      // loud static, so hold odd trailing bytes for the next frame.
      if (buf.length % 2 === 1) {
        this.pcmCarry = buf.subarray(buf.length - 1);
        buf = buf.subarray(0, buf.length - 1);
      }
      if (buf.length < 2) return;
      this.deps.send({
        type: 'tts-chunk',
        turnId: this.deps.turnId,
        seq: this.seq++,
        audioBase64: buf.toString('base64'),
        mime: TTS_PCM_MIME,
      });
    });
    this.ws.on('close', () => {
      this.clearSafetyTimer();
      if (!this.cancelled && this.finishing) {
        this.deps.send({ type: 'tts-end', turnId: this.deps.turnId });
      }
    });
    this.ws.on('error', (err) => {
      // Cancelling a still-CONNECTING socket makes ws emit "closed before the
      // connection was established" — expected during barge-in / rapid turns,
      // not a failure worth logging.
      if (this.cancelled) return;
      // Connection-level failure (bad key, network) — voice silently drops
      // for this turn; the text answer is unaffected.
      log.warn('speak ws error', err);
    });
  }

  /** Feed visible answer text as it streams. */
  feed(text: string): void {
    if (this.cancelled || !text) return;
    // Skip fenced code blocks entirely — nobody wants brackets read aloud.
    // (Draw/annotate fences never reach here; this handles normal ``` blocks.)
    let rest = text;
    while (rest.length > 0) {
      const idx = rest.indexOf('```');
      if (idx === -1) {
        if (!this.inCodeFence) this.buf += rest;
        break;
      }
      if (!this.inCodeFence) this.buf += rest.slice(0, idx);
      this.inCodeFence = !this.inCodeFence;
      rest = rest.slice(idx + 3);
    }
    this.drain(false);
  }

  /** Stream ended — flush the remainder; tts-end follows the server close. */
  finish(): void {
    if (this.cancelled || this.finishing) return;
    this.finishing = true;
    this.drain(true);
    this.wsSend({ type: 'Flush' });
    this.wsSend({ type: 'Close' });
    this.safetyTimer = setTimeout(() => {
      try { this.ws.terminate(); } catch { /* already closed */ }
    }, CLOSE_SAFETY_MS);
  }

  /** Hard stop: no further synthesis or sends (user toggled voice off / new turn). */
  cancel(): void {
    this.cancelled = true;
    this.buf = '';
    this.outbox = [];
    this.clearSafetyTimer();
    try { this.ws.terminate(); } catch { /* already closed */ }
  }

  private clearSafetyTimer(): void {
    if (this.safetyTimer) {
      clearTimeout(this.safetyTimer);
      this.safetyTimer = null;
    }
  }

  private wsSend(obj: Record<string, unknown>): void {
    const payload = JSON.stringify(obj);
    if (this.wsOpen) {
      try { this.ws.send(payload); } catch { /* closing */ }
    } else {
      this.outbox.push(payload);
    }
  }

  /**
   * Cut speakable pieces out of the buffer. Sentences always end a piece;
   * before ANY audio has been produced, clause boundaries (comma/colon/
   * semicolon) do too — so the voice starts on the opening words instead of
   * waiting for the first full stop.
   */
  private drain(flush: boolean): void {
    const out: string[] = [];
    let start = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const c = this.buf[i];
      const next = i + 1 < this.buf.length ? this.buf[i + 1] : '';
      // The whitespace lookahead keeps "3.5" / "v4.2" / "1,200" intact.
      const sentenceEnd = c === '\n'
        || ((c === '.' || c === '!' || c === '?') && next !== '' && /\s/.test(next));
      const clauseEnd = !this.firstChunkSent && out.length === 0
        && (c === ',' || c === ';' || c === ':') && next !== '' && /\s/.test(next);
      if (sentenceEnd || clauseEnd || i - start >= MAX_SENTENCE_CHARS) {
        out.push(this.buf.slice(start, i + 1));
        start = i + 1;
      }
    }
    this.buf = this.buf.slice(start);
    if (flush && this.buf.trim().length > 0) {
      out.push(this.buf);
      this.buf = '';
    }
    let firstPieceOfTurn = false;
    for (const piece of out) {
      const clean = sanitizeForSpeech(piece);
      if (!clean) continue;
      if (!this.firstChunkSent) firstPieceOfTurn = true;
      this.wsSend({ type: 'Speak', text: clean + ' ' });
      this.firstChunkSent = true;
    }
    // A Flush finalizes the buffered text at an arbitrary point with no
    // lookahead, so every flush is a prosody reset (Deepgram documents the
    // quality hit and caps flushes at 20/60s). Flush exactly twice per turn:
    // once after the opening clause so speech starts immediately, and once in
    // finish(); between those, Aura synthesizes complete sentences on its own.
    if (firstPieceOfTurn) this.wsSend({ type: 'Flush' });
  }
}
