// src/lib/annotationRender.ts
// Shared geometry + drawing for Live Assist on-screen annotations.
// Mirrors the backend's primitive language (services/liveAssist/annotations):
// coordinates are normalized 0-1000 across the captured frame's width (x) and
// height (y); strokeWidth/size are device-independent px.
//
// Rendering style: Excalidraw-like hand-drawn strokes via Rough.js (the same
// engine Excalidraw uses) + Excalifont for text. Generation is seeded per
// primitive so re-renders / the verification composite produce the same
// jitter instead of wobbling on every paint.
//
// Two consumers:
//   - AnnotationLayer (SVG) — the live, animated overlay the user sees.
//   - compositeAnnotations (canvas) — bakes the same marks onto a fresh
//     screen capture for the backend's verification pass (the overlay window
//     is content-protected, so a plain capture can't see its own marks).

import rough from 'roughjs';
import type { RoughGenerator } from 'roughjs/bin/generator';
import type { Drawable, Options as RoughOptions } from 'roughjs/bin/core';

export interface PrimitiveStyle {
  color?: string;
  strokeWidth?: number;
  fill?: string;
}

export type AnnotationPrimitive =
  | ({ kind: 'ellipse'; x: number; y: number; w: number; h: number } & PrimitiveStyle)
  | ({ kind: 'rect'; x: number; y: number; w: number; h: number; rx?: number } & PrimitiveStyle)
  | ({ kind: 'line'; x1: number; y1: number; x2: number; y2: number; dashed?: boolean } & PrimitiveStyle)
  | ({ kind: 'arrow'; x1: number; y1: number; x2: number; y2: number } & PrimitiveStyle)
  | ({ kind: 'path'; points: [number, number][]; smooth?: boolean; closed?: boolean } & PrimitiveStyle)
  | ({ kind: 'text'; x: number; y: number; text: string; size?: number } & PrimitiveStyle)
  // The renderer owns the grid layout (column widths, auto-fit font, centered
  // cells), so cell text can never overflow a border. The model supplies data.
  | ({ kind: 'table'; x: number; y: number; w: number; title?: string; headers: string[]; rows: string[][] } & PrimitiveStyle);

export interface AnnotationsPayload {
  turnId: string;
  displayId?: string;
  items: AnnotationPrimitive[];
  ttlMs: number;
  /** Marks came from grounded ```annotate actions (real UI targets) — drive
   *  the step-by-step guide cursor. Free-form ```draw sketches leave it off. */
  guide?: boolean;
  /** Estimated time (ms) the turn's narration takes to speak. The guide cursor
   *  spreads its walk across this so it keeps pace with the voice. */
  paceTotalMs?: number;
  /** Synced-walkthrough mode: the conductor sends cumulative marks one segment
   *  at a time, so the cursor just flies to the NEWEST mark instead of walking
   *  the whole set on its own timer. */
  driven?: boolean;
}

export const DEFAULT_COLOR = '#FF5C5C';
export const DEFAULT_STROKE = 4;
export const DEFAULT_TEXT_SIZE = 22;

/** Excalidraw's handwriting font (subset copied into assets) + handwritten fallbacks. */
export const HAND_FONT = `'Excalifont', 'Segoe Print', 'Comic Sans MS', 'Chalkboard SE', cursive`;

export const mapX = (x: number, width: number): number => (x / 1000) * width;
export const mapY = (y: number, height: number): number => (y / 1000) * height;

/** Deterministic per-item seed so SVG render and canvas composite jitter identically. */
export const seedFor = (index: number): number => 42 + index * 7919;

export interface TextSpec {
  x: number;
  y: number;
  text: string;
  size: number;
  color: string;
}

export interface RenderedPrimitive {
  drawables: Drawable[];
  texts: TextSpec[];
}

/** Hex → rgba at the given alpha so a fill behind text stays a light tint, not
 *  an opaque slab. Non-hex colors pass through unchanged. */
const withAlpha = (color: string, alpha: number): string => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  let hex = m[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const roughOpts = (prim: AnnotationPrimitive, seed: number): RoughOptions => {
  const color = prim.color ?? DEFAULT_COLOR;
  const opts: RoughOptions = {
    stroke: color,
    strokeWidth: prim.strokeWidth ?? DEFAULT_STROKE,
    roughness: 1.4,
    bowing: 1.1,
    seed,
  };
  if (prim.fill && prim.fill !== 'none') {
    // Solid light TINT, not hachure: pencil-stripes behind text (e.g. a table
    // header) are unreadable, and a tint never becomes an opaque slab over the
    // text. The hand-drawn border strokes still carry the sketchy look.
    opts.fill = withAlpha(prim.fill, 0.22);
    opts.fillStyle = 'solid';
  }
  return opts;
};

/** Arrowhead barb endpoints for an arrow ending at (x2,y2). */
export const arrowHead = (
  x1: number, y1: number, x2: number, y2: number, size: number,
): [[number, number], [number, number]] => {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7;
  return [
    [x2 - size * Math.cos(angle - spread), y2 - size * Math.sin(angle - spread)],
    [x2 - size * Math.cos(angle + spread), y2 - size * Math.sin(angle + spread)],
  ];
};

/**
 * Convert one primitive into Rough.js drawables (sketchy strokes) + text
 * specs, mapped to a width×height px surface. Pure — same input + seed
 * always yields the same strokes.
 */
export const primitiveToRough = (
  gen: RoughGenerator,
  prim: AnnotationPrimitive,
  width: number,
  height: number,
  seed: number,
): RenderedPrimitive => {
  const opts = roughOpts(prim, seed);
  const stroke = prim.strokeWidth ?? DEFAULT_STROKE;

  switch (prim.kind) {
    case 'ellipse':
      return {
        drawables: [gen.ellipse(
          mapX(prim.x + prim.w / 2, width), mapY(prim.y + prim.h / 2, height),
          Math.max(2, mapX(prim.w, width)), Math.max(2, mapY(prim.h, height)),
          opts,
        )],
        texts: [],
      };
    case 'rect':
      // Rough has no rounded rect — the sketchy stroke reads "soft" anyway.
      return {
        drawables: [gen.rectangle(
          mapX(prim.x, width), mapY(prim.y, height),
          mapX(prim.w, width), mapY(prim.h, height),
          opts,
        )],
        texts: [],
      };
    case 'line':
      return {
        drawables: [gen.line(
          mapX(prim.x1, width), mapY(prim.y1, height),
          mapX(prim.x2, width), mapY(prim.y2, height),
          prim.dashed ? { ...opts, strokeLineDash: [stroke * 3, stroke * 2.5] } : opts,
        )],
        texts: [],
      };
    case 'arrow': {
      const x1 = mapX(prim.x1, width), y1 = mapY(prim.y1, height);
      const x2 = mapX(prim.x2, width), y2 = mapY(prim.y2, height);
      const [[ax, ay], [bx, by]] = arrowHead(x1, y1, x2, y2, Math.max(14, stroke * 3.5));
      return {
        drawables: [
          gen.line(x1, y1, x2, y2, opts),
          gen.line(ax, ay, x2, y2, { ...opts, seed: seed + 1 }),
          gen.line(bx, by, x2, y2, { ...opts, seed: seed + 2 }),
        ],
        texts: [],
      };
    }
    case 'path': {
      const pts = prim.points.map(
        ([px, py]) => [mapX(px, width), mapY(py, height)] as [number, number],
      );
      if (prim.smooth) {
        // curve() does Rough's own smoothing; close the loop by returning to
        // the start point since curve has no closed mode.
        const curvePts = prim.closed ? [...pts, pts[0]] : pts;
        return { drawables: [gen.curve(curvePts, opts)], texts: [] };
      }
      return {
        drawables: [prim.closed ? gen.polygon(pts, opts) : gen.linearPath(pts, opts)],
        texts: [],
      };
    }
    case 'text':
      return {
        drawables: [],
        texts: [{
          x: mapX(prim.x, width),
          y: mapY(prim.y, height),
          text: prim.text,
          size: prim.size ?? DEFAULT_TEXT_SIZE,
          color: prim.color ?? DEFAULT_COLOR,
        }],
      };
    case 'table': {
      const px = mapX(prim.x, width), py = mapY(prim.y, height);
      const pw = mapX(prim.w, width);
      const cols = Math.max(1, prim.headers.length);
      const colW = pw / cols;
      const rowCount = prim.rows.length;
      const color = prim.color ?? DEFAULT_COLOR;
      // Crisp-ish strokes for a grid; no fill on the border (only the header).
      const gridOpts: RoughOptions = {
        stroke: color, strokeWidth: prim.strokeWidth ?? DEFAULT_STROKE,
        roughness: 1.0, bowing: 0.7, seed,
      };

      // Uniform font sized to the TIGHTEST column so no cell overflows its width.
      const colChars = (c: number): number => {
        let m = (prim.headers[c] ?? '').length;
        for (const r of prim.rows) m = Math.max(m, (r[c] ?? '').length);
        return Math.max(1, m);
      };
      let fontSize = 26;
      for (let c = 0; c < cols; c++) fontSize = Math.min(fontSize, (0.82 * colW) / (colChars(c) * 0.58));
      fontSize = Math.max(11, Math.round(fontSize));
      const rowH = Math.round(fontSize * 2);
      const titleSize = prim.title
        ? Math.max(12, Math.round(Math.min(fontSize * 1.2, (0.95 * pw) / (prim.title.length * 0.58))))
        : 0;
      const titleH = prim.title ? Math.round(titleSize * 1.6) : 0;

      const gridTop = py + titleH;
      const gridH = rowH * (1 + rowCount); // header row + body rows
      const drawables: Drawable[] = [];
      const texts: TextSpec[] = [];

      if (prim.fill && prim.fill !== 'none') {
        drawables.push(gen.rectangle(px, gridTop, pw, rowH, { ...gridOpts, fill: withAlpha(prim.fill, 0.22), fillStyle: 'solid' }));
      }
      drawables.push(gen.rectangle(px, gridTop, pw, gridH, gridOpts));
      for (let c = 1; c < cols; c++) {
        const lx = px + c * colW;
        drawables.push(gen.line(lx, gridTop, lx, gridTop + gridH, { ...gridOpts, seed: seed + c }));
      }
      for (let r = 1; r <= rowCount; r++) {
        const ly = gridTop + r * rowH;
        drawables.push(gen.line(px, ly, px + pw, ly, { ...gridOpts, seed: seed + 100 + r }));
      }

      if (prim.title) texts.push({ x: px + pw / 2, y: py + titleH / 2, text: prim.title, size: titleSize, color });
      for (let c = 0; c < cols; c++) {
        if (prim.headers[c]) texts.push({ x: px + c * colW + colW / 2, y: gridTop + rowH / 2, text: prim.headers[c], size: fontSize, color });
      }
      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < cols; c++) {
          if (prim.rows[r][c]) texts.push({ x: px + c * colW + colW / 2, y: gridTop + rowH + r * rowH + rowH / 2, text: prim.rows[r][c], size: fontSize, color });
        }
      }
      return { drawables, texts };
    }
    default:
      return { drawables: [], texts: [] };
  }
};

/**
 * Bake annotation marks onto a screen capture for the verification pass,
 * using the same seeded Rough strokes the user is seeing. Returns bare
 * base64 JPEG (no data URL prefix), or null on any failure — callers treat
 * null as "skip verification", never as an error.
 */
export const compositeAnnotations = async (
  frameDataUrl: string,
  items: AnnotationPrimitive[],
): Promise<string | null> => {
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('frame decode failed'));
      img.src = frameDataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);

    const rc = rough.canvas(canvas);
    const gen = rc.generator;
    items.forEach((prim, i) => {
      try {
        const { drawables, texts } = primitiveToRough(gen, prim, canvas.width, canvas.height, seedFor(i));
        for (const d of drawables) rc.draw(d);
        for (const t of texts) {
          ctx.font = `${t.size}px ${HAND_FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = Math.max(3, t.size / 6);
          ctx.strokeStyle = 'rgba(0,0,0,0.65)';
          ctx.strokeText(t.text, t.x, t.y);
          ctx.fillStyle = t.color;
          ctx.fillText(t.text, t.x, t.y);
        }
      } catch { /* skip bad prim */ }
    });

    const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  } catch {
    return null;
  }
};
