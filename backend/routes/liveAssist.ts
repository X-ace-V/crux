// routes/liveAssist.ts
// WebSocket endpoint for live-assist. One socket per renderer session.
//
// Protocol (JSON messages):
//   Client → server:
//     { type: 'audio', stream: 'mic'|'sys', pcm: <base64 Int16LE 16kHz mono> }
//     { type: 'config', ... }    // reserved for Milestone B (triggerMode, model, etc.)
//     { type: 'manual-trigger' } // reserved for Milestone B
//     { type: 'ping' }
//   Server → client:
//     { type: 'ready' }
//     { type: 'transcript', stream, text, durationMs, endedAt }
//     { type: 'status', state }
//     { type: 'error', code, message, terminal, providerId?, retryAfterMs? }
//     { type: 'pong' }
//
// Binary frames are NOT used — base64 JSON keeps the wire format trivially
// debuggable and plays nicely with Electron's contextBridge.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { LiveAssistSession, type LiveAssistOutbound } from '../services/liveAssist/index.js';
import { LiveAssistError } from '../services/liveAssist/errors.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LIVE-ASSIST-WS');

// Upper bound on the socket's unflushed send buffer — if the client isn't
// draining and bytes pile up, we'd rather drop transcripts than blow
// main-process memory. bufferedAmount is the real backpressure signal.
const MAX_OUTBOUND_BUFFER_BYTES = 1_000_000;
// Sanity cap on renderer-supplied full-res / composite frames (~9MB of
// base64) so a buggy client can't balloon memory.
const MAX_CLIENT_FRAME_CHARS = 12_000_000;

type WSClient = {
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  readyState: number;
  bufferedAmount: number;
  on: (event: string, handler: (...args: any[]) => void) => void;
  OPEN: number;
};

const decodePcm = (base64: string): Float32Array => {
  const buf = Buffer.from(base64, 'base64');
  const samples = new Float32Array(buf.length / 2);
  for (let i = 0; i < samples.length; i++) {
    const s = buf.readInt16LE(i * 2);
    samples[i] = s / 32768;
  }
  return samples;
};

export const registerLiveAssistRoute = (fastify: FastifyInstance): void => {
  // @fastify/websocket itself is registered once in server-local.ts before
  // listen() — we only attach the route handler here.
  fastify.get('/api/live-assist', { websocket: true }, (socket: WSClient, req: FastifyRequest) => {
    const userId = (req as any).authUser?.slug || 'unknown';
    log.info(`WS open (user=${userId})`);

    const send = (msg: LiveAssistOutbound) => {
      if (socket.readyState !== socket.OPEN) return;
      if (socket.bufferedAmount > MAX_OUTBOUND_BUFFER_BYTES) {
        log.warn('Outbound socket buffer backed up, dropping message');
        return;
      }
      try {
        socket.send(JSON.stringify(msg));
      } catch (err) {
        log.warn('send failed', err);
      }
    };

    const session = new LiveAssistSession({ userId, send });

    session.start().catch((err) => {
      log.error('session start failed', err);
      try { socket.close(1011, err instanceof LiveAssistError ? err.code : 'start-failed'); } catch {}
    });

    socket.on('message', (raw: Buffer) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        log.warn('dropped non-JSON frame');
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'audio': {
          if (msg.stream !== 'mic' && msg.stream !== 'sys') return;
          if (typeof msg.pcm !== 'string') return;
          let samples: Float32Array;
          try {
            samples = decodePcm(msg.pcm);
          } catch (err) {
            log.warn('bad pcm frame', err);
            return;
          }
          // Fire-and-forget; session never throws for per-chunk errors
          void session.feedPcm(msg.stream, samples);
          break;
        }
        case 'frame': {
          // Renderer pushes a screen frame whenever its perceptual hash
          // changes. Payload: { jpegBase64, hash, width, height, sensitive? }.
          // No data URL prefix — pure base64. The session caches it; the
          // dispatcher decides per-turn whether to attach it.
          if (typeof msg.jpegBase64 !== 'string' || typeof msg.hash !== 'string') return;
          session.ingestFrame({
            jpegBase64: msg.jpegBase64,
            hash: msg.hash,
            width: typeof msg.width === 'number' ? msg.width : 0,
            height: typeof msg.height === 'number' ? msg.height : 0,
            capturedAt: typeof msg.capturedAt === 'number' ? msg.capturedAt : Date.now(),
            sensitive: msg.sensitive === true,
            displayId: typeof msg.displayId === 'string' ? msg.displayId : undefined,
            cleanJpegBase64: typeof msg.cleanJpegBase64 === 'string' ? msg.cleanJpegBase64 : undefined,
          });
          break;
        }
        case 'verify-frame': {
          // Renderer's answer to a verify-request: a fresh capture with the
          // current annotation marks composited onto it. Empty string means
          // the renderer couldn't produce one — the pipeline skips verifying.
          if (typeof msg.turnId !== 'string') return;
          const jpeg = typeof msg.jpegBase64 === 'string' && msg.jpegBase64.length <= MAX_CLIENT_FRAME_CHARS
            ? msg.jpegBase64 : '';
          session.ingestVerifyFrame(
            msg.turnId,
            jpeg,
            typeof msg.displayId === 'string' ? msg.displayId : undefined,
          );
          break;
        }
        case 'ground-frame': {
          // Renderer's answer to a ground-frame-request: a full-resolution
          // capture for the annotation grounding pass. Empty string → the
          // backend falls back to the cached stream frame.
          if (typeof msg.turnId !== 'string') return;
          const jpeg = typeof msg.jpegBase64 === 'string' && msg.jpegBase64.length <= MAX_CLIENT_FRAME_CHARS
            ? msg.jpegBase64 : '';
          session.ingestGroundFrame(
            msg.turnId,
            jpeg,
            typeof msg.displayId === 'string' ? msg.displayId : undefined,
          );
          break;
        }
        case 'set-context': {
          // Renderer pushes its current main-agent provider so the resolver's
          // rule 3 ("mirror normal-mode provider") has data. Optional — null
          // clears the hint.
          const id = typeof msg.mainAgentProviderId === 'string' ? msg.mainAgentProviderId : undefined;
          session.setMainAgentProvider(id);
          break;
        }
        case 'manual-trigger':
          void session.manualTrigger();
          break;
        case 'new-session':
          // User clicked the "new chat" button while live mode is active.
          // Drops the current session if it has no turns, allocates a fresh id.
          void session.newSession();
          break;
        case 'resume-session': {
          if (typeof msg.sessionId !== 'string' || !msg.sessionId) return;
          void session.resumeSession(msg.sessionId);
          break;
        }
        case 'text-input': {
          if (typeof msg.text !== 'string') return;
          session.submitTextInput(msg.text);
          break;
        }
        case 'pause-audio':
          session.setAudioPaused(true);
          break;
        case 'resume-audio':
          session.setAudioPaused(false);
          break;
        case 'set-tts':
          // Renderer's "hear responses" toggle — also sent right after connect
          // so a session starts with the persisted preference.
          session.setTtsEnabled(msg.enabled === true);
          break;
        case 'tts-interrupt':
          // Barge-in: user spoke over the assistant's voice. Renderer already
          // stopped playback; this kills the synthesis stream server-side.
          session.interruptTts();
          break;
        case 'set-tts-voice':
          // Voice picked in the model menu's Deepgram entry. Sanitized inside;
          // applies from the next turn.
          session.setTtsVoice(msg.voice);
          break;
        case 'persona-edit-start':
          // User opened the persona editor inside the input pill. Suppress
          // hint dispatch until `persona-edit-end` arrives.
          session.setPersonaEditing(true);
          break;
        case 'persona-edit-end':
          session.setPersonaEditing(false);
          break;
        case 'persona-update': {
          // Renderer saved a new persona via REST; re-read from the DB rather
          // than trust the WS payload (the WS handler doesn't run the REST
          // sanitizer — a crafted payload could otherwise bypass the 3k cap,
          // control-char strip, or override fencing).
          void session.refreshPersonaFromDb();
          break;
        }
        case 'set-pref':
        case 'clear-pref':
          // Persistent prefs are written via REST (/api/live-assist/prefs).
          // After the REST call returns, the renderer sends `refresh-resolved`
          // so the session re-reads the prefs file. Pure WS messages here
          // would race the file cache.
          break;
        case 'refresh-resolved':
          // Re-read prefs and push provider updates. The renderer calls this
          // after PUT /api/live-assist/prefs so the running session picks up
          // the new explicit provider/model.
          session.publishResolved();
          break;
        case 'ping':
          send({ type: 'status', state: 'listening' });
          break;
        default:
          break;
      }
    });

    socket.on('close', () => {
      log.info(`WS close (user=${userId})`);
      session.close();
    });

    socket.on('error', (err: unknown) => {
      log.warn('WS error', err);
      session.close();
    });
  });
};
