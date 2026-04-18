// services/liveAssist/frameStore.ts
// Per-session latest screen frame cache. The renderer pushes JPEG frames
// over the WebSocket whenever the screen meaningfully changes (perceptual
// hash differs from the last sent). We hold ONE current frame per session
// and hand it to the LLM dispatcher when a turn references the screen.

const MAX_FRAME_AGE_MS = 60_000; // discard frames older than 1 minute
const MAX_FRAME_BYTES = 2_000_000; // sanity cap (~2MB) so a runaway client can't OOM us

export interface CachedFrame {
  jpegBase64: string;       // already-base64-encoded JPEG bytes (no data URL prefix)
  hash: string;             // 16-char hex perceptual hash from the renderer
  width: number;
  height: number;
  capturedAt: number;       // Date.now()
  /** True if the renderer flagged this frame as containing sensitive content (banking, password fields). */
  sensitive?: boolean;
}

export class FrameStore {
  private current: CachedFrame | null = null;

  set(frame: CachedFrame): boolean {
    if (frame.jpegBase64.length > MAX_FRAME_BYTES) return false;
    this.current = frame;
    return true;
  }

  /** Latest cached frame if it's still fresh enough to be useful. */
  get(): CachedFrame | null {
    if (!this.current) return null;
    if (Date.now() - this.current.capturedAt > MAX_FRAME_AGE_MS) return null;
    return this.current;
  }

  clear(): void {
    this.current = null;
  }
}
