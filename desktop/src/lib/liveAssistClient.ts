// src/lib/liveAssistClient.ts
// Thin WebSocket client + audio capture pipeline for live-assist.
// The hook in src/hooks/useLiveAssist.ts is the React adapter on top.
//
// Design notes:
//   - Owns: mic MediaStream, system-audio MediaStream, two AudioContexts,
//     two AudioWorkletNodes, one WebSocket, and a reconnect timer.
//   - Does NOT own: UI state — emits events. The hook lifts those into React.
//   - Never throws across the public API — all failures become 'error' events.

import type { LiveAssistErrorCode } from './liveAssistErrors';

export interface LiveAssistHistoryMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: string;
}

export type LiveAssistEvent =
  | { type: 'state'; state: 'idle' | 'connecting' | 'listening' | 'reconnecting' | 'stopped' | 'thinking' }
  | { type: 'transcript'; stream: 'mic' | 'sys'; text: string; durationMs: number; endedAt: number }
  | { type: 'error'; code: LiveAssistErrorCode | string; message: string; terminal: boolean; providerId?: string }
  | { type: 'provider-resolved'; providerId: string; modelId: string; source: string }
  | { type: 'frame-ack'; hash: string; ageMs: number }
  | { type: 'hint-start'; providerId: string; modelId: string; source: string; triggerReason: string; usedFrame: boolean }
  | { type: 'hint-token'; text: string }
  | { type: 'hint-end'; usd: number; inputTokens: number; outputTokens: number; stopReason: string }
  | { type: 'cost'; usdSession: number }
  | { type: 'session-ready'; sessionId: string; title: string | null; messages: LiveAssistHistoryMessage[]; persona: string | null }
  | { type: 'title-update'; sessionId: string; title: string }
  | { type: 'audio-paused'; paused: boolean }
  | { type: 'persona-editing'; editing: boolean }
  | { type: 'persona-updated'; sessionId: string; persona: string | null }
  | { type: 'retrying'; attempt: number; maxAttempts: number; nextWaitMs: number }
  | { type: 'vad'; active: boolean };

export type LiveAssistListener = (ev: LiveAssistEvent) => void;

interface StartOptions {
  wsUrl: string;
  /** JWT token. Passed as a query param because browser WS can't set headers. */
  token: string;
  /** Whether to also attempt system-audio loopback capture. */
  captureSystemAudio: boolean;
  /** Provider id the user has selected in normal-agent mode (resolver hint). */
  mainAgentProviderId?: string;
}

// Vite-native asset URL. In dev this resolves to an http://localhost:5173/...
// asset; in the packaged build it's a relative file:// path inside dist/ so
// it works under Electron's file:// origin. Both cases: no manual path mgmt.
const WORKLET_URL = new URL('../workers/liveAssistPcmWorklet.js', import.meta.url).href;
const RECONNECT_DELAY_MS = 2_000;
const MAX_RECONNECT_ATTEMPTS = 5;

// Renderer-only helper. Asks Electron for display media — the main process's
// setDisplayMediaRequestHandler grants us `audio: 'loopback'` (system-mixer
// audio) plus a video source we drop immediately. We don't want the screen
// picker, we don't want video — just loopback audio as a MediaStream.
const getLoopbackStream = async (): Promise<MediaStream | null> => {
  try {
    const stream = await (navigator.mediaDevices as any).getDisplayMedia({
      audio: true,
      video: true,
    }) as MediaStream;
    // Immediately stop and remove the video track — it's just a token the API required.
    for (const track of stream.getVideoTracks()) {
      try { track.stop(); stream.removeTrack(track); } catch { /* ignore */ }
    }
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      console.warn('[LiveAssist] loopback: getDisplayMedia returned no audio tracks');
      return null;
    }
    console.log('[LiveAssist] loopback audio track acquired:', audioTracks[0].label || '(unnamed)');
    return stream;
  } catch (err: any) {
    console.warn('[LiveAssist] loopback getDisplayMedia failed:', err?.name, err?.message || err);
    return null;
  }
};

export class LiveAssistClient {
  private ws: WebSocket | null = null;
  private listener: LiveAssistListener;
  private opts: StartOptions | null = null;
  private micCtx: AudioContext | null = null;
  private sysCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private sysStream: MediaStream | null = null;
  private micWorklet: AudioWorkletNode | null = null;
  private sysWorklet: AudioWorkletNode | null = null;
  private stopped = true;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;

  constructor(listener: LiveAssistListener) {
    this.listener = listener;
  }

  async start(opts: StartOptions): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    this.opts = opts;
    this.emit({ type: 'state', state: 'connecting' });

    // 1. Acquire mic. This is required — without it we can't do anything useful.
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err: any) {
      const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError';
      this.emit({
        type: 'error',
        code: denied ? 'MIC_DENIED' : 'AUDIO_DEVICE_LOST',
        message: typeof err?.message === 'string' ? err.message : 'Microphone unavailable',
        terminal: denied,
      });
      await this.stop();
      return;
    }

    // 2. Try system-audio loopback — non-fatal on failure.
    if (opts.captureSystemAudio) {
      this.sysStream = await getLoopbackStream();
      if (!this.sysStream) {
        this.emit({
          type: 'error',
          code: 'LOOPBACK_UNAVAILABLE',
          message: 'System audio capture is not available on this platform.',
          terminal: false,
        });
      }
    }

    // 3. Open WebSocket. URL params carry the JWT because browser WS has no headers.
    const url = new URL(opts.wsUrl);
    url.searchParams.set('token', opts.token);
    try {
      await this.connect(url.toString());
    } catch (err: any) {
      this.emit({
        type: 'error',
        code: 'BACKEND_UNREACHABLE',
        message: typeof err?.message === 'string' ? err.message : 'Could not reach the live-assist server.',
        terminal: false,
      });
      this.scheduleReconnect();
      return;
    }

    // 4. Wire audio pipelines. Must happen after ws so chunks have somewhere to go.
    try {
      await this.wireAudioPipelines();
    } catch (err: any) {
      this.emit({
        type: 'error',
        code: 'INTERNAL',
        message: typeof err?.message === 'string' ? err.message : 'Audio pipeline setup failed.',
        terminal: true,
      });
      await this.stop();
      return;
    }

    // Push the main-agent provider hint right after connect so the resolver
    // has it before the first trigger fires.
    if (opts.mainAgentProviderId) {
      this.setMainAgentProvider(opts.mainAgentProviderId);
    }

    this.emit({ type: 'state', state: 'listening' });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearReconnect();
    try { this.ws?.close(1000, 'client-stop'); } catch {}
    this.ws = null;
    this.teardownAudio();
    this.emit({ type: 'state', state: 'stopped' });
  }

  /** Push a manual-trigger to the backend (hotkey or button). Safe no-op if not connected. */
  manualTrigger(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try { this.ws.send(JSON.stringify({ type: 'manual-trigger' })); } catch { /* ignore */ }
  }

  /** Push a screen frame to the backend. Used by ScreenCaptureLoop on pHash change. */
  sendFrame(payload: { jpegBase64: string; hash: string; width: number; height: number; capturedAt: number }): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type: 'frame', ...payload }));
    } catch { /* socket closed mid-flight; capture loop will retry next tick */ }
  }

  /** End the current live session (drop if empty) and start a fresh one. */
  newSession(): void {
    this.sendJson({ type: 'new-session' });
  }

  /** Load a past session's messages and adopt its id for further turns. */
  resumeSession(sessionId: string): void {
    this.sendJson({ type: 'resume-session', sessionId });
  }

  /** Push a typed message — bypasses the quiet window, dispatches immediately. */
  sendTextInput(text: string): void {
    this.sendJson({ type: 'text-input', text });
  }

  setAudioPaused(paused: boolean): void {
    this.sendJson({ type: paused ? 'pause-audio' : 'resume-audio' });
  }

  /** Tell the backend the persona editor is open/closed. Pauses hint dispatch while open. */
  setPersonaEditing(editing: boolean): void {
    this.sendJson({ type: editing ? 'persona-edit-start' : 'persona-edit-end' });
  }

  /** Signal the running session to re-read the persona from the DB after a
   *  REST PUT. The payload intentionally carries no body — the backend does
   *  not trust values arriving over WS for persona content. */
  updatePersona(): void {
    this.sendJson({ type: 'persona-update' });
  }

  private sendJson(obj: unknown): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try { this.ws.send(JSON.stringify(obj)); } catch { /* ignore */ }
  }

  /** Tell the backend to re-resolve the active provider (after a pref change). */
  refreshResolved(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try { this.ws.send(JSON.stringify({ type: 'refresh-resolved' })); } catch { /* ignore */ }
  }

  /** Update the main-agent provider hint mid-session. */
  setMainAgentProvider(providerId?: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try { this.ws.send(JSON.stringify({ type: 'set-context', mainAgentProviderId: providerId ?? null })); } catch { /* ignore */ }
  }

  // ── Internals ──

  private emit(ev: LiveAssistEvent): void {
    try { this.listener(ev); } catch (err) { console.warn('[LiveAssist] listener threw', err); }
  }

  private connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      let settled = false;
      ws.binaryType = 'arraybuffer';

      ws.addEventListener('open', () => {
        this.ws = ws;
        this.reconnectAttempts = 0;
        settled = true;
        resolve();
      });
      ws.addEventListener('error', (ev) => {
        if (settled) return;
        settled = true;
        reject(new Error('WebSocket error'));
        void ev;
      });
      ws.addEventListener('close', (ev) => {
        if (!settled) {
          settled = true;
          reject(new Error(`WebSocket closed before open (code ${ev.code})`));
          return;
        }
        this.handleClose(ev.code, ev.reason);
      });
      ws.addEventListener('message', (msg) => {
        if (typeof msg.data !== 'string') return;
        this.handleInbound(msg.data);
      });
    });
  }

  private handleInbound(data: string): void {
    let msg: any;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ready':
        break;
      case 'status':
        // Server tells us listening / thinking; surface it so UI can show spinner.
        if (msg.state === 'thinking') this.emit({ type: 'state', state: 'thinking' });
        else if (msg.state === 'listening') this.emit({ type: 'state', state: 'listening' });
        break;
      case 'transcript':
        this.emit({
          type: 'transcript',
          stream: msg.stream === 'sys' ? 'sys' : 'mic',
          text: String(msg.text || ''),
          durationMs: Number(msg.durationMs || 0),
          endedAt: Number(msg.endedAt || Date.now()),
        });
        break;
      case 'provider-resolved':
        this.emit({
          type: 'provider-resolved',
          providerId: String(msg.providerId || ''),
          modelId: String(msg.modelId || ''),
          source: String(msg.source || 'auto-cheapest'),
        });
        break;
      case 'hint-start':
        this.emit({
          type: 'hint-start',
          providerId: String(msg.providerId || ''),
          modelId: String(msg.modelId || ''),
          source: String(msg.source || 'auto-cheapest'),
          triggerReason: String(msg.triggerReason || 'manual'),
          usedFrame: Boolean(msg.usedFrame),
        });
        break;
      case 'frame-ack':
        this.emit({
          type: 'frame-ack',
          hash: String(msg.hash || ''),
          ageMs: Number(msg.ageMs || 0),
        });
        break;
      case 'session-ready':
        this.emit({
          type: 'session-ready',
          sessionId: String(msg.sessionId || ''),
          title: msg.title ?? null,
          messages: Array.isArray(msg.messages) ? msg.messages.map((m: any) => ({
            id: String(m.id || ''),
            role: m.role === 'agent' ? 'agent' : 'user',
            content: String(m.content || ''),
            timestamp: String(m.timestamp || ''),
          })) : [],
          persona: typeof msg.persona === 'string' && msg.persona.length > 0 ? msg.persona : null,
        });
        break;
      case 'persona-editing':
        this.emit({ type: 'persona-editing', editing: !!msg.editing });
        break;
      case 'persona-updated':
        this.emit({
          type: 'persona-updated',
          sessionId: String(msg.sessionId || ''),
          persona: typeof msg.persona === 'string' && msg.persona.length > 0 ? msg.persona : null,
        });
        break;
      case 'title-update':
        this.emit({
          type: 'title-update',
          sessionId: String(msg.sessionId || ''),
          title: String(msg.title || ''),
        });
        break;
      case 'audio-paused':
        this.emit({ type: 'audio-paused', paused: !!msg.paused });
        break;
      case 'vad':
        // Real-time voice activity from the backend's energy VAD. Drives
        // the input pill's listening glow + "Listening..." text. Without
        // this case the message is silently dropped, glow never shows.
        this.emit({ type: 'vad', active: !!msg.active });
        break;
      case 'retrying':
        this.emit({
          type: 'retrying',
          attempt: Number(msg.attempt || 0),
          maxAttempts: Number(msg.maxAttempts || 0),
          nextWaitMs: Number(msg.nextWaitMs || 0),
        });
        break;
      case 'hint-token':
        this.emit({ type: 'hint-token', text: String(msg.text || '') });
        break;
      case 'hint-end':
        this.emit({
          type: 'hint-end',
          usd: Number(msg.usd || 0),
          inputTokens: Number(msg.inputTokens || 0),
          outputTokens: Number(msg.outputTokens || 0),
          stopReason: String(msg.stopReason || 'unknown'),
        });
        break;
      case 'cost':
        this.emit({ type: 'cost', usdSession: Number(msg.usdSession || 0) });
        break;
      case 'error':
        // String() on a plain object yields "[object Object]" — guard against
        // mis-typed server payloads before propagating to the UI.
        this.emit({
          type: 'error',
          code: typeof msg.code === 'string' ? msg.code : 'INTERNAL',
          message: typeof msg.message === 'string' ? msg.message : '',
          terminal: Boolean(msg.terminal),
          providerId: msg.providerId,
        });
        break;
    }
  }

  private handleClose(code: number, _reason: string): void {
    this.ws = null;
    if (this.stopped) return;
    this.emit({ type: 'state', state: 'reconnecting' });
    if (code === 1008 || code === 4401) {
      // Auth failure — don't reconnect blindly
      this.emit({ type: 'error', code: 'INVALID_KEY', message: 'Authentication failed.', terminal: true });
      void this.stop();
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.emit({ type: 'error', code: 'BACKEND_UNREACHABLE', message: 'Gave up reconnecting.', terminal: true });
      void this.stop();
      return;
    }
    this.reconnectAttempts++;
    this.clearReconnect();
    const delay = RECONNECT_DELAY_MS * this.reconnectAttempts;
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.opts) return;
      const url = new URL(this.opts.wsUrl);
      url.searchParams.set('token', this.opts.token);
      this.connect(url.toString())
        .then(() => {
          // Audio pipelines are still running; chunks resume flowing automatically
          this.emit({ type: 'state', state: 'listening' });
        })
        .catch(() => this.scheduleReconnect());
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer != null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async wireAudioPipelines(): Promise<void> {
    if (!this.micStream) throw new Error('mic not acquired');

    this.micCtx = new AudioContext();
    await this.micCtx.audioWorklet.addModule(WORKLET_URL);
    this.micWorklet = this.buildPipeline(this.micCtx, this.micStream, 'mic');

    if (this.sysStream) {
      this.sysCtx = new AudioContext();
      await this.sysCtx.audioWorklet.addModule(WORKLET_URL);
      this.sysWorklet = this.buildPipeline(this.sysCtx, this.sysStream, 'sys');
    }
  }

  private buildPipeline(ctx: AudioContext, stream: MediaStream, label: 'mic' | 'sys'): AudioWorkletNode {
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'live-assist-pcm');
    // One-time sanity log so you can see both streams' first chunks arriving
    // in DevTools. If you only ever see `[LiveAssist] first pcm chunk mic` but
    // never `sys`, loopback isn't producing audio.
    let firstChunkLogged = false;
    node.port.onmessage = (ev) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (!firstChunkLogged) {
        firstChunkLogged = true;
        console.log(`[LiveAssist] first pcm chunk ${label} (${(ev.data as ArrayBuffer).byteLength} bytes)`);
      }
      const buf = ev.data as ArrayBuffer;
      let bin = '';
      const bytes = new Uint8Array(buf);
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as any);
      }
      const base64 = btoa(bin);
      try {
        this.ws.send(JSON.stringify({ type: 'audio', stream: label, pcm: base64 }));
      } catch {
        // socket may have closed mid-flight; ignore — reconnect will re-establish
      }
    };
    source.connect(node);
    // Don't connect node to destination — we don't want to hear ourselves
    return node;
  }

  private teardownAudio(): void {
    try { this.micWorklet?.disconnect(); } catch {}
    try { this.sysWorklet?.disconnect(); } catch {}
    try { this.micCtx?.close(); } catch {}
    try { this.sysCtx?.close(); } catch {}
    this.micStream?.getTracks().forEach((t) => { try { t.stop(); } catch {} });
    this.sysStream?.getTracks().forEach((t) => { try { t.stop(); } catch {} });
    this.micStream = null;
    this.sysStream = null;
    this.micCtx = null;
    this.sysCtx = null;
    this.micWorklet = null;
    this.sysWorklet = null;
  }
}
