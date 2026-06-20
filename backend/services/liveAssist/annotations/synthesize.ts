// services/liveAssist/annotations/synthesize.ts
// Turn grounded annotate-actions + their resolved bounding boxes into
// renderable primitives. Pure geometry — no I/O, fully re-runnable, which is
// what lets the verification loop re-synthesize with corrected boxes.

import type {
  AnnotateAction,
  AnnotationPrimitive,
  NormBox,
} from './types.js';

export const DEFAULT_COLOR = '#FF5C5C';
const LABEL_SIZE = 22;

// A mark must FIT its target: a thick high-contrast border swallows a small
// button. Scale stroke and label to the element's smaller side (norm units),
// clamped so big panels don't get a hairline and tiny icons don't get a slab.
const strokeFor = (box: NormBox): number => {
  const minDim = Math.min(box[2], box[3]);
  return Math.min(5, Math.max(2, Math.round(minDim * 0.07)));
};
const labelSizeFor = (box: NormBox): number => {
  const minDim = Math.min(box[2], box[3]);
  return Math.min(24, Math.max(13, Math.round(minDim * 0.45)));
};

/** One verifiable mark. A single-target action yields one; a path yields one
 *  per grounded waypoint so the verifier can correct individual route points. */
export interface AnnotationCheck {
  actionIdx: number;
  /** Set only for a path waypoint; identifies which box in boxesByAction to fix. */
  waypointIdx?: number;
  target: string;
  markDescription: string;
}

export interface SynthesizedPlan {
  items: AnnotationPrimitive[];
  checks: AnnotationCheck[];
}

const clamp01k = (n: number): number => Math.min(1000, Math.max(0, n));

const center = (box: NormBox): [number, number] => [box[0] + box[2] / 2, box[1] + box[3] / 2];

/** Where to anchor a label / arrow tail so it stays on-screen: pull toward screen center. */
const offsetToward = (
  from: [number, number],
  dist: number,
): [number, number] => {
  const [x, y] = from;
  let dx = 500 - x;
  let dy = 500 - y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  return [clamp01k(x + dx * dist), clamp01k(y + dy * dist)];
};

const labelFor = (
  text: string,
  box: NormBox,
  color: string,
): AnnotationPrimitive => {
  // Above the box when there's headroom, otherwise below.
  const [cx] = center(box);
  const y = box[1] > 70 ? box[1] - 18 : clamp01k(box[1] + box[3] + 38);
  return { kind: 'text', x: cx, y, text, size: labelSizeFor(box), color };
};

const describeMark = (action: AnnotateAction): string => {
  switch (action.action) {
    case 'circle': return 'an ellipse drawn around the element';
    case 'box': return 'a rectangle drawn around the element';
    case 'arrow':
    case 'point': return 'an arrow pointing at the element';
    case 'underline': return 'a line drawn under the element';
    case 'label': return 'a text label placed next to the element';
    case 'path': return 'a path connecting the waypoints';
    case 'clear': return ''; // never drawn — handled by the turn runner
  }
};

/**
 * Build primitives for one grounded action. `boxes` carries one entry for a
 * single-target action, or one per waypoint (in order) for a path. Returns
 * [] when grounding failed for the action's target(s).
 */
export const synthesizeAction = (
  action: AnnotateAction,
  boxes: (NormBox | undefined)[],
): AnnotationPrimitive[] => {
  // 'clear' is a lifecycle command, not a mark — the turn runner handles it.
  if (action.action === 'clear') return [];
  const color = action.color ?? DEFAULT_COLOR;

  if (action.action === 'path') {
    const points = boxes.filter((b): b is NormBox => !!b).map(center);
    if (points.length < 2) return [];
    const out: AnnotationPrimitive[] = [
      { kind: 'path', points, smooth: true, color, strokeWidth: 5 },
      // Dots at both ends so start/finish read clearly.
      { kind: 'ellipse', x: points[0][0] - 7, y: points[0][1] - 7, w: 14, h: 14, color, fill: color },
      { kind: 'ellipse', x: points[points.length - 1][0] - 7, y: points[points.length - 1][1] - 7, w: 14, h: 14, color, fill: color },
    ];
    if (action.label) {
      const mid = points[Math.floor(points.length / 2)];
      out.push({ kind: 'text', x: mid[0], y: clamp01k(mid[1] - 22), text: action.label, size: LABEL_SIZE, color });
    }
    return out;
  }

  const box = boxes[0];
  if (!box) return [];
  const [bx, by, bw, bh] = box;
  const out: AnnotationPrimitive[] = [];

  const stroke = strokeFor(box);
  switch (action.action) {
    case 'circle': {
      // Inflate just enough to hug without covering — tighter on small targets.
      const padX = Math.max(4, bw * 0.12);
      const padY = Math.max(4, bh * 0.15);
      out.push({
        kind: 'ellipse',
        x: clamp01k(bx - padX), y: clamp01k(by - padY),
        w: Math.min(1000, bw + padX * 2), h: Math.min(1000, bh + padY * 2),
        color, strokeWidth: stroke,
      });
      break;
    }
    case 'box': {
      const pad = Math.max(3, Math.min(bw, bh) * 0.08);
      out.push({
        kind: 'rect',
        x: clamp01k(bx - pad), y: clamp01k(by - pad),
        w: Math.min(1000, bw + pad * 2), h: Math.min(1000, bh + pad * 2),
        rx: 8, color, strokeWidth: stroke,
      });
      break;
    }
    case 'underline': {
      const y = clamp01k(by + bh + 6);
      out.push({ kind: 'line', x1: bx, y1: y, x2: clamp01k(bx + bw), y2: y, color, strokeWidth: stroke });
      break;
    }
    case 'arrow':
    case 'point': {
      const c = center(box);
      const tail = offsetToward(c, Math.max(110, Math.max(bw, bh)));
      // Tip lands just outside the box edge along the tail→center line.
      const dx = c[0] - tail[0];
      const dy = c[1] - tail[1];
      const len = Math.hypot(dx, dy) || 1;
      const edgeDist = Math.min(Math.abs(bw / 2 / (dx / len || 1e-6)), Math.abs(bh / 2 / (dy / len || 1e-6)));
      const gap = Math.min(edgeDist + 8, len - 10);
      const tip: [number, number] = [c[0] - (dx / len) * gap, c[1] - (dy / len) * gap];
      out.push({ kind: 'arrow', x1: tail[0], y1: tail[1], x2: tip[0], y2: tip[1], color, strokeWidth: Math.max(3, stroke) });
      if (action.label) {
        out.push({ kind: 'text', x: tail[0], y: clamp01k(tail[1] + (tail[1] > c[1] ? 26 : -16)), text: action.label, size: labelSizeFor(box), color });
      }
      return out; // label already handled
    }
    case 'label':
      // Pure label — no shape, just the text anchored to the element.
      out.push(labelFor(action.label ?? '', box, color));
      return out;
  }

  if (action.label) out.push(labelFor(action.label, box, color));
  return out;
};

/**
 * Synthesize the whole plan. `boxesByAction[i]` holds the resolved boxes for
 * actions[i] (length 1, or one per waypoint for paths). Actions whose
 * grounding failed contribute nothing — better no mark than a wrong mark.
 */
export const synthesizePlan = (
  actions: AnnotateAction[],
  boxesByAction: (NormBox | undefined)[][],
): SynthesizedPlan => {
  const items: AnnotationPrimitive[] = [];
  const checks: AnnotationCheck[] = [];
  actions.forEach((action, i) => {
    const boxes = boxesByAction[i] ?? [];
    const prims = synthesizeAction(action, boxes);
    if (prims.length === 0) return;
    items.push(...prims);
    // 'clear' never produces primitives, so it can't reach here.
    if (action.action === 'clear') return;
    if (action.action === 'path') {
      // One check per grounded waypoint so the verifier can nudge individual
      // route points — a route is only as right as the points it passes through.
      action.waypoints.forEach((waypoint, w) => {
        if (!boxes[w]) return;
        checks.push({ actionIdx: i, waypointIdx: w, target: waypoint, markDescription: 'a point on the drawn route' });
      });
      return;
    }
    checks.push({
      actionIdx: i,
      target: (action as { target: string }).target,
      markDescription: describeMark(action),
    });
  });
  return { items, checks };
};
