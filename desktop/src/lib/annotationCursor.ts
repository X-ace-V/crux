// src/lib/annotationCursor.ts
// Geometry for the Live Assist guide cursor — the illustrative pointer that
// travels between grounded marks step by step ("click here, then here"). Pure
// functions only: stop extraction, quadratic-bezier travel, easing. The cursor
// is purely visual; it never touches the OS hardware cursor.

import { mapX, mapY, type AnnotationPrimitive } from './annotationRender';

/** A point the cursor visits, in overlay pixels (== SVG user units). */
export interface CursorStop {
  x: number;
  y: number;
}

// Stops landing closer than this (px) are the same element seen twice (e.g. a
// circle + its arrow) — collapse them so the cursor doesn't double-tap a spot.
const MERGE_DIST_PX = 26;

// The hotspot a primitive draws the eye to: shapes → their center, an arrow →
// its tip, a line/underline → its midpoint. Labels and free-form sketch strokes
// aren't "stops" the cursor should narrate, so they return null.
const hotspotNorm = (prim: AnnotationPrimitive): [number, number] | null => {
  switch (prim.kind) {
    case 'ellipse':
    case 'rect':
      return [prim.x + prim.w / 2, prim.y + prim.h / 2];
    case 'arrow':
      return [prim.x2, prim.y2];
    case 'line':
      return [(prim.x1 + prim.x2) / 2, (prim.y1 + prim.y2) / 2];
    case 'path':
    case 'text':
    case 'table':
      return null;
  }
};

/** Ordered, de-duplicated pixel stops for the cursor, in mark order. */
export const cursorStops = (
  items: AnnotationPrimitive[],
  width: number,
  height: number,
): CursorStop[] => {
  const stops: CursorStop[] = [];
  for (const prim of items) {
    const hotspot = hotspotNorm(prim);
    if (!hotspot) continue;
    const x = mapX(hotspot[0], width);
    const y = mapY(hotspot[1], height);
    const prev = stops[stops.length - 1];
    if (prev && Math.hypot(prev.x - x, prev.y - y) < MERGE_DIST_PX) continue;
    stops.push({ x, y });
  }
  return stops;
};

const ENTRY_OFFSET_PX = 150;

/**
 * Where the cursor glides in from before reaching the first stop — offset from
 * stop 0 toward the screen center so it enters from on-screen, never from a
 * corner, and a lone single stop still gets an attention-drawing approach.
 */
export const entryPoint = (
  first: CursorStop,
  width: number,
  height: number,
): CursorStop => {
  let dx = width / 2 - first.x;
  let dy = height / 2 - first.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  return { x: first.x + dx * ENTRY_OFFSET_PX, y: first.y + dy * ENTRY_OFFSET_PX };
};

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const ELLIPSE_TRACE_POINTS = 28;

/**
 * The pixel polyline the cursor traces to "draw" a primitive's border — around
 * an ellipse, around a rect, along a line/arrow, or the path itself. Labels
 * (text) have no outline; they ride with their shape's reveal.
 */
export const outlineFor = (
  prim: AnnotationPrimitive,
  width: number,
  height: number,
): CursorStop[] | null => {
  switch (prim.kind) {
    case 'ellipse': {
      const cx = mapX(prim.x + prim.w / 2, width);
      const cy = mapY(prim.y + prim.h / 2, height);
      const rx = mapX(prim.w, width) / 2;
      const ry = mapY(prim.h, height) / 2;
      const pts: CursorStop[] = [];
      for (let i = 0; i <= ELLIPSE_TRACE_POINTS; i++) {
        const a = -Math.PI / 2 + (i / ELLIPSE_TRACE_POINTS) * Math.PI * 2;
        pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
      }
      return pts;
    }
    case 'rect': {
      const x1 = mapX(prim.x, width);
      const y1 = mapY(prim.y, height);
      const x2 = mapX(prim.x + prim.w, width);
      const y2 = mapY(prim.y + prim.h, height);
      return [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }, { x: x1, y: y1 }];
    }
    case 'line':
    case 'arrow':
      return [
        { x: mapX(prim.x1, width), y: mapY(prim.y1, height) },
        { x: mapX(prim.x2, width), y: mapY(prim.y2, height) },
      ];
    case 'path':
      return prim.points.map(([px, py]) => ({ x: mapX(px, width), y: mapY(py, height) }));
    case 'text':
    case 'table':
      return null;
  }
};

/** Point at fraction t (0..1) along a pixel polyline, by arc length. */
export const pointAlong = (pts: CursorStop[], t: number): CursorStop => {
  if (pts.length <= 1) return pts[0] ?? { x: 0, y: 0 };
  const segLen: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segLen.push(d);
    total += d;
  }
  if (total === 0) return pts[0];
  let target = Math.min(Math.max(t, 0), 1) * total;
  for (let i = 0; i < segLen.length; i++) {
    if (target <= segLen[i]) {
      const f = segLen[i] ? target / segLen[i] : 0;
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f };
    }
    target -= segLen[i];
  }
  return pts[pts.length - 1];
};

/**
 * Point at parameter t along a quadratic bezier from p0 to p1, with the control
 * point pushed perpendicular to the line so travel arcs like a hand movement
 * instead of a ruler-straight slide. Arc height scales with distance, capped.
 */
export const quadPoint = (p0: CursorStop, p1: CursorStop, t: number): CursorStop => {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy) || 1;
  const arc = Math.min(len * 0.18, 70);
  const cx = (p0.x + p1.x) / 2 + (-dy / len) * arc;
  const cy = (p0.y + p1.y) / 2 + (dx / len) * arc;
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * cx + t * t * p1.x,
    y: u * u * p0.y + 2 * u * t * cy + t * t * p1.y,
  };
};
