// services/liveAssist/tts/walkthroughSynth.ts
// Step 4 of the synced walkthrough: synthesize each narration segment as its
// OWN audio clip and measure its exact duration. Tight sync needs to know when
// segment k's speech ends so the renderer can fire segment k+1's cursor + mark
// at that instant — and Deepgram Aura gives no word timing, so we measure it
// here: Speak+Flush one segment at a time, attribute the PCM that comes back
// before the "Flushed" control message to that segment, and derive ms from the
// linear16 byte count. One WS for the whole turn; segments stay in input order.

import { WebSocket } from 'ws';
import { createLogger } from '../../../utils/logger.js';
import { DEFAULT_TTS_VOICE, sanitizeTtsVoice, sanitizeForSpeech, TTS_PCM_MIME } from './streamer.js';

const log = createLogger('LIVE-TTS-WALK');

const SAMPLE_RATE = 24_000;
const BYTES_PER_SAMPLE = 2; // linear16
const SYNTH_TIMEOUT_MS = 60_000;
const wsUrlFor = (voice: string): string =>
  `wss://api.deepgram.com/v1/speak?model=${encodeURIComponent(voice)}&encoding=linear16&sample_rate=${SAMPLE_RATE}`;

export interface SynthSegment {
  /** base64 linear16 PCM at 24 kHz (empty when the segment had no speakable text). */
  audioBase64: string;
  mime: string;
  /** Playback duration in ms, derived from the PCM byte count. */
  ms: number;
}

const pcmMs = (byteLength: number): number =>
  Math.round((byteLength / BYTES_PER_SAMPLE / SAMPLE_RATE) * 1000);

/**
 * Synthesize each text in order, returning one SynthSegment per input (aligned
 * 1:1, including empty entries for blank segments). Resolves with whatever was
 * produced even on error/timeout — the caller treats missing audio as ms:0.
 */
export const synthesizeSegments = (
  apiKey: string,
  voice: string | undefined,
  texts: string[],
): Promise<SynthSegment[]> =>
  new Promise((resolve) => {
    const clean = texts.map((t) => sanitizeForSpeech(t));
    const results: SynthSegment[] = [];
    let chunks: Buffer[] = [];
    let idx = 0;
    let settled = false;

    const ws = new WebSocket(wsUrlFor(sanitizeTtsVoice(voice ?? DEFAULT_TTS_VOICE)), {
      headers: { Authorization: `Token ${apiKey}` },
    });
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.terminate(); } catch { /* already closed */ }
      resolve(results);
    };
    const timer = setTimeout(finish, SYNTH_TIMEOUT_MS);

    // Drive segment N only after segment N-1's "Flushed" lands, so PCM never
    // straddles a segment boundary.
    const sendNext = () => {
      while (idx < clean.length && !clean[idx]) {
        results.push({ audioBase64: '', mime: TTS_PCM_MIME, ms: 0 }); // blank segment
        idx += 1;
      }
      if (idx >= clean.length) {
        try { ws.send(JSON.stringify({ type: 'Close' })); } catch { /* closing */ }
        return;
      }
      chunks = [];
      try {
        ws.send(JSON.stringify({ type: 'Speak', text: `${clean[idx]} ` }));
        ws.send(JSON.stringify({ type: 'Flush' }));
      } catch { finish(); }
    };

    ws.on('open', sendNext);
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        chunks.push(Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer));
        return;
      }
      let type: unknown;
      try { type = JSON.parse(data.toString())?.type; } catch { return; }
      if (type !== 'Flushed') return;
      const pcm = Buffer.concat(chunks);
      results.push({ audioBase64: pcm.toString('base64'), mime: TTS_PCM_MIME, ms: pcmMs(pcm.length) });
      idx += 1;
      sendNext();
    });
    ws.on('close', finish);
    ws.on('error', (err) => { log.warn('walkthrough synth ws error', err); finish(); });
  });
