// src/workers/phashWorker.ts
// Web Worker that computes a 64-bit perceptual hash (average-hash, aHash) for
// a JPEG so the renderer can cheaply tell "is this screen meaningfully
// different from the last frame I sent?" without shipping every frame.
//
// Algorithm:
//   1. Decode JPEG into an OffscreenCanvas
//   2. Resize to 8x8 grayscale
//   3. Compute mean luminance
//   4. Each pixel ≥ mean → 1, else → 0  → 64 bits
//   5. Encode as 16-char hex string
//
// Hamming distance ≥ ~10 bits between two hashes = "significantly different
// screen" in practice. Comparison happens on the main thread.

type IncomingMessage = { id: number; jpegBase64: string };
type OutgoingMessage =
  | { id: number; ok: true; hash: string; width: number; height: number }
  | { id: number; ok: false; error: string };

const HASH_SIZE = 8; // 8x8 = 64 bits
let cachedCanvas: OffscreenCanvas | null = null;
let cachedCtx: OffscreenCanvasRenderingContext2D | null = null;

const getCanvas = (): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } => {
  if (cachedCanvas && cachedCtx) return { canvas: cachedCanvas, ctx: cachedCtx };
  const canvas = new OffscreenCanvas(HASH_SIZE, HASH_SIZE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');
  cachedCanvas = canvas;
  cachedCtx = ctx;
  return { canvas, ctx };
};

const base64ToBlob = (b64: string): Blob => {
  // Strip optional data URL prefix
  const stripped = b64.startsWith('data:') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const bin = atob(stripped);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
};

const computeHash = async (jpegBase64: string): Promise<{ hash: string; width: number; height: number }> => {
  const blob = base64ToBlob(jpegBase64);
  const bitmap = await createImageBitmap(blob);
  const { canvas, ctx } = getCanvas();
  // Draw scaled to 8x8 — built-in bilinear interpolation does the downsample.
  ctx.clearRect(0, 0, HASH_SIZE, HASH_SIZE);
  ctx.drawImage(bitmap, 0, 0, HASH_SIZE, HASH_SIZE);
  const imgData = ctx.getImageData(0, 0, HASH_SIZE, HASH_SIZE);
  const px = imgData.data;
  // Convert to grayscale + compute mean
  const gray = new Uint8Array(HASH_SIZE * HASH_SIZE);
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    const r = px[i * 4];
    const g = px[i * 4 + 1];
    const b = px[i * 4 + 2];
    const v = (r * 0.299 + g * 0.587 + b * 0.114) | 0;
    gray[i] = v;
    sum += v;
  }
  const mean = sum / gray.length;
  // 64 bits → 16 hex chars
  let hex = '';
  for (let nibble = 0; nibble < 16; nibble++) {
    let n = 0;
    for (let bit = 0; bit < 4; bit++) {
      const idx = nibble * 4 + bit;
      if (gray[idx] >= mean) n |= (1 << (3 - bit));
    }
    hex += n.toString(16);
  }
  const w = bitmap.width;
  const h = bitmap.height;
  bitmap.close();
  return { hash: hex, width: w, height: h };
};

self.onmessage = async (ev: MessageEvent<IncomingMessage>) => {
  const { id, jpegBase64 } = ev.data;
  try {
    const { hash, width, height } = await computeHash(jpegBase64);
    const out: OutgoingMessage = { id, ok: true, hash, width, height };
    (self as any).postMessage(out);
  } catch (err: unknown) {
    // Worker scope — can't import from utils/errors (side-effect imports blow up
    // the worker bundle). Inline a safe stringifier so {} never leaks as
    // "[object Object]" back to the main thread.
    let errorMsg = 'phash failed';
    if (err instanceof Error && err.message) errorMsg = err.message;
    else if (typeof err === 'string' && err) errorMsg = err;
    else if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
      errorMsg = (err as { message: string }).message;
    }
    const out: OutgoingMessage = { id, ok: false, error: errorMsg };
    (self as any).postMessage(out);
  }
};

export {};
