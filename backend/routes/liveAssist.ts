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
import { createLogger } from '../utils/logger.js';

const log = createLogger('LIVE-ASSIST-WS');

// Upper bound on queued outbound messages — if the socket is backed up,
// we'd rather drop transcripts than blow main-process memory.
const MAX_OUTBOUND_QUEUE = 200;

type WSClient = {
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  readyState: number;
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

    let outboundQueue = 0;
    const send = (msg: LiveAssistOutbound) => {
      if (socket.readyState !== socket.OPEN) return;
      if (outboundQueue > MAX_OUTBOUND_QUEUE) {
        log.warn('Outbound queue backed up, dropping message');
        return;
      }
      outboundQueue++;
      try {
        socket.send(JSON.stringify(msg));
      } catch (err) {
        log.warn('send failed', err);
      } finally {
        outboundQueue--;
      }
    };

    const session = new LiveAssistSession({ userId, send });

    session.start().catch((err) => {
      log.error('session start failed', err);
      try { socket.close(1011, 'start-failed'); } catch {}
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
        case 'ping':
          send({ type: 'status', state: 'listening' });
          break;
        case 'config':
        case 'manual-trigger':
          // Milestone B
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
