// src/lib/screenCaptureLoop.ts
// Owns the 1 fps screen-capture loop while Live Assist is active.
//
// Flow per tick:
//   1. Ask Electron main for a JPEG of the current screen (already throttled
//      to a fixed size + quality).
//   2. Hand to a Web Worker that computes a 64-bit perceptual hash.
//   3. Compare to the last sent hash via Hamming distance. If it changed
//      "significantly" (≥10 bits), send the frame to the backend over WS.
//   4. Otherwise drop it — no point shipping the same screen.
//
// The backend caches one frame per session; the dispatcher picks it up
// when a turn references the screen.

import { compositeAnnotations, type AnnotationPrimitive } from './annotationRender';

const TICK_MS = 1_000;
const HAMMING_THRESHOLD = 10; // bits of difference that count as "changed"

const hammingHex = (a: string, b: string): number => {
  if (a.length !== b.length) return 64;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    let xor = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (xor) {
      diff += xor & 1;
      xor >>= 1;
    }
  }
  return diff;
};

const stripDataUrl = (s: string): string => s.startsWith('data:') ? s.slice(s.indexOf(',') + 1) : s;

/** Main process returns a success object (legacy: a bare data URL string) or a structured error envelope. */
type CaptureResult =
  | string
  | { dataUrl: string; displayId?: string }
  | { error: string; status?: string; message?: string }
  | null;

export interface CaptureLoopDeps {
  /** Returns the current screen capture, the error envelope, or null. */
  captureFrame: () => Promise<CaptureResult>;
  /** Send a frame to the backend over the existing WS. */
  sendFrame: (payload: { jpegBase64: string; hash: string; width: number; height: number; capturedAt: number; displayId?: string; cleanJpegBase64?: string }) => void;
  /** Optional callback when capture or hashing fails — used by UI to surface
   *  errors. `code` is the machine-readable error from main (e.g.
   *  'screen-permission-restart') when the failure came from a capture envelope. */
  onError?: (err: Error, code?: string) => void;
  /**
   * Fires when the screen ACTUALLY changed (pHash distance over threshold) —
   * not on forced sends. Used to expire on-screen annotations the moment the
   * UI underneath them moves.
   */
  onScreenChanged?: () => void;
  /**
   * Current on-screen annotation marks, if any. The annotation overlay is
   * content-protected (invisible to capture), so the marks are composited
   * onto outgoing frames here — otherwise the model can't see its own
   * drawings when the user asks about them. The pHash is still computed on
   * the RAW frame so dedup/screen-change detection ignores our own marks.
   */
  getAnnotationItems?: () => AnnotationPrimitive[] | null;
}

const HUMAN_ERROR: Record<string, string> = {
  'screen-permission-denied': 'Screen Recording permission is not granted. Open System Settings → Privacy & Security → Screen Recording and enable Crux.',
  'screen-permission-restart': 'Screen Recording was just granted. Restart Crux so it can start sharing your screen.',
  'no-sources': 'No screen sources available. Your display may be locked or asleep.',
  'empty-thumbnail': 'Screen frame was empty (display might be sleeping).',
  'capture-exception': 'Screen capture crashed. Try toggling Live Assist off and on.',
};

export class ScreenCaptureLoop {
  private deps: CaptureLoopDeps;
  private timer: number | null = null;
  private worker: Worker | null = null;
  private busy = false;
  private lastHash: string | null = null;
  private nextHashRequestId = 1;
  private pending: Map<number, (res: { hash: string; width: number; height: number } | null) => void> = new Map();

  constructor(deps: CaptureLoopDeps) {
    this.deps = deps;
  }

  start(): void {
    if (this.timer != null) return;
    try {
      // Vite-friendly worker URL — bundled correctly in dev and packaged.
      this.worker = new Worker(new URL('../workers/phashWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev) => {
        const { id, ok } = ev.data;
        const resolve = this.pending.get(id);
        if (!resolve) return;
        this.pending.delete(id);
        if (ok) resolve({ hash: ev.data.hash, width: ev.data.width, height: ev.data.height });
        else resolve(null);
      };
    } catch (err) {
      this.deps.onError?.(err as Error);
    }
    this.timer = window.setInterval(() => { void this.tick(); }, TICK_MS);
    // Fire one immediately so the backend has SOMETHING the moment a visual
    // question lands.
    void this.tick();
  }

  stop(): void {
    if (this.timer != null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    try { this.worker?.terminate(); } catch { /* ignore */ }
    this.worker = null;
    this.lastHash = null;
    this.pending.clear();
    this.busy = false;
    this.forceSend = false;
  }

  /** Force the next tick to send a frame regardless of pHash similarity.
   *  Called from the hook when the user starts speaking so the backend's
   *  frame cache is guaranteed fresh at dispatch time, even on static
   *  screens where pHash would normally dedup the tick away. */
  forceNextSend(): void {
    this.forceSend = true;
  }

  private forceSend = false;

  private async tick(): Promise<void> {
    if (this.busy) return; // skip if previous tick still running
    this.busy = true;
    try {
      const result = await this.deps.captureFrame();
      if (!result) return;
      // Error envelope from main → surface a single human message and pause
      // the loop until the user fixes it. We don't kill the loop entirely
      // because some errors (display sleep) self-heal.
      if (typeof result === 'object' && 'error' in result) {
        const human = HUMAN_ERROR[result.error] ?? result.message ?? 'Screen capture failed.';
        this.deps.onError?.(new Error(human), result.error);
        return;
      }
      const dataUrl = typeof result === 'string' ? result : result.dataUrl;
      const displayId = typeof result === 'string' ? undefined : result.displayId;
      const jpegBase64 = stripDataUrl(dataUrl);
      const meta = await this.hash(jpegBase64);
      if (!meta) return;
      const distance = this.lastHash ? hammingHex(this.lastHash, meta.hash) : 64;
      const changed = distance >= HAMMING_THRESHOLD;
      if (!changed && !this.forceSend) return; // screen hasn't changed enough
      this.forceSend = false;
      // Only a REAL change (not a forced refresh of a static screen) counts
      // as "the screen moved" for annotation expiry — otherwise every spoken
      // turn would wipe the marks the user just asked for.
      if (changed && this.lastHash) this.deps.onScreenChanged?.();
      this.lastHash = meta.hash;
      // Active marks are invisible to capture (content-protected overlay) —
      // bake them into the outgoing frame so the model sees its own drawings.
      // The RAW frame rides along as cleanJpegBase64: grounding must see the
      // screen without marks, or the vision model grounds onto them.
      let shipBase64 = jpegBase64;
      let cleanJpegBase64: string | undefined;
      const items = this.deps.getAnnotationItems?.();
      if (items && items.length > 0) {
        const composited = await compositeAnnotations(dataUrl, items);
        if (composited) {
          shipBase64 = composited;
          cleanJpegBase64 = jpegBase64;
        }
      }
      this.deps.sendFrame({
        jpegBase64: shipBase64,
        hash: meta.hash,
        width: meta.width,
        height: meta.height,
        capturedAt: Date.now(),
        displayId,
        cleanJpegBase64,
      });
    } catch (err) {
      this.deps.onError?.(err as Error);
    } finally {
      this.busy = false;
    }
  }

  private hash(jpegBase64: string): Promise<{ hash: string; width: number; height: number } | null> {
    if (!this.worker) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = this.nextHashRequestId++;
      this.pending.set(id, resolve);
      this.worker!.postMessage({ id, jpegBase64 });
      // Safety timeout — never let one stuck hash request stall the loop.
      window.setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          resolve(null);
        }
      }, 3_000);
    });
  }
}
