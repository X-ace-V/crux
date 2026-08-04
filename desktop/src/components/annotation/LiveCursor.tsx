import { useEffect, useMemo, useRef } from 'react';
import {
  cursorStops,
  outlineFor,
  pointAlong,
  entryPoint,
  quadPoint,
  easeInOutCubic,
  type CursorStop,
} from '../../lib/annotationCursor';
import { mapX, mapY, type AnnotationPrimitive } from '../../lib/annotationRender';

/**
 * The Live Assist guide cursor. Two modes:
 *
 *  - DEFAULT (tracing): the cursor DRAWS each mark — it glides to a shape, then
 *    traces along its border (ellipse perimeter, rect edges, the arrow/line)
 *    while the ink follows, so marks are never "magically" there. It reveals
 *    one mark at a time (via onStep) at an unhurried, explain-it pace.
 *
 *  - DRIVEN (synced walkthrough, currently dormant): each update adds a mark and
 *    the cursor flies to the newest one — the conductor sequences it to audio.
 *
 * rAF over SVG transforms, no per-frame React render. Renders inside the
 * annotation <svg>, whose viewBox is 1:1 with pixels, so coords are raw.
 */

// Tracing pace — deliberately unhurried, like someone explaining at a board.
// Travel time scales with DISTANCE (Clicky-style): short hops snappy, long ones
// slower, so the glide reads natural instead of one fixed speed.
const TRAVEL_SPEED_PX_PER_MS = 0.85; // ~850 px/s
const MIN_TRAVEL_MS = 450;
const MAX_TRAVEL_MS = 1300;
const TRACE_MS = 1750; // draw along the border (ink follows)
const HOLD_MS = 850; // pause on it after drawing
const FADE_MS = 550;
// Mid-flight flourish: the cursor swells slightly and a soft glow rises,
// peaking at the midpoint of a glide (sin), so it feels alive in motion.
const TRAVEL_SCALE_PEAK = 0.22;
const TRAVEL_GLOW_PEAK = 0.55;
const travelMs = (dist: number): number =>
  Math.min(MAX_TRAVEL_MS, Math.max(MIN_TRAVEL_MS, dist / TRAVEL_SPEED_PX_PER_MS));
const distBetween = (a: CursorStop, b: CursorStop): number => Math.hypot(a.x - b.x, a.y - b.y);

// Pace-to-narration bounds: the walk is stretched/compressed to finish inside
// paceTotalMs, but clamped so a huge plan never blurs past legibility and a
// short one never crawls. Kept near 1 so the ink-draw animation (fixed
// TRACE_DRAW_MS in AnnotationApp) stays visually attached to the cursor.
const PACE_SCALE_MIN = 0.5;
const PACE_SCALE_MAX = 1.5;

// Driven-mode timing (dormant walkthrough path).
const DRIVEN_TRAVEL_MS = 700;
const DRIVEN_DWELL_MS = 1300;

interface TraceStep {
  /** Pixel polyline the cursor traces to draw this shape. */
  outline: CursorStop[];
  /** Item index of the shape — revealed as the cursor traces it. */
  shapeIdx: number;
  /** The shape's label, placed after tracing — the cursor glides to it so it
   *  doesn't appear from thin air. */
  label?: { point: CursorStop; idx: number };
}

interface LiveCursorProps {
  items: AnnotationPrimitive[];
  width: number;
  height: number;
  color: string;
  /** Fired as the cursor STARTS drawing a step, with the item index to reveal
   *  through — so the caller draws each mark exactly as the cursor traces it. */
  onStep?: (revealThroughIndex: number) => void;
  /** Estimated narration speaking time (ms) — the tracing walk is paced to
   *  finish inside this window so marks stay in step with the voice. */
  paceTotalMs?: number;
  /** Synced-walkthrough mode (dormant): fly to the newest mark per update. */
  driven?: boolean;
}

function LiveCursor({ items, width, height, color, onStep, paceTotalMs, driven }: LiveCursorProps) {
  // Tracing steps: one per shape. A following text primitive becomes that
  // shape's label (a spot the cursor visits to "place" it).
  const steps = useMemo<TraceStep[]>(() => {
    const out: TraceStep[] = [];
    items.forEach((prim, i) => {
      const outline = outlineFor(prim, width, height);
      if (outline && outline.length > 0) {
        out.push({ outline, shapeIdx: i });
      } else if (prim.kind === 'text' && out.length > 0 && !out[out.length - 1].label) {
        out[out.length - 1].label = {
          point: { x: mapX(prim.x, width), y: mapY(prim.y, height) },
          idx: i,
        };
      }
    });
    return out;
  }, [items, width, height]);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;

  const stops = useMemo(() => cursorStops(items, width, height), [items, width, height]);
  const stopsRef = useRef(stops);
  stopsRef.current = stops;

  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  // Driven mode carries the cursor's position across segment updates.
  const lastPosRef = useRef<CursorStop | null>(null);

  const groupRef = useRef<SVGGElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  const glowRef = useRef<SVGCircleElement>(null);

  // ── Driven (dormant walkthrough): fly to the newest mark, pulse, rest ──
  useEffect(() => {
    if (!driven) return;
    const count = stops.length;
    if (count === 0) return;
    const group = groupRef.current;
    const ring = ringRef.current;
    let raf = 0;
    let startTs = 0;
    const posOf = (idx: number): CursorStop => {
      const live = stopsRef.current;
      if (live.length === 0) return { x: width / 2, y: height / 2 };
      if (idx < 0) return entryPoint(live[0], width, height);
      return live[Math.min(idx, live.length - 1)];
    };
    const from = lastPosRef.current ?? posOf(-1);
    const frame = (ts: number) => {
      if (!startTs) startTs = ts;
      const elapsed = ts - startTs;
      const target = posOf(count - 1);
      let pos: CursorStop;
      let ringProgress = -1;
      if (elapsed < DRIVEN_TRAVEL_MS) {
        pos = quadPoint(from, target, easeInOutCubic(elapsed / DRIVEN_TRAVEL_MS));
      } else {
        pos = target;
        const dwelt = elapsed - DRIVEN_TRAVEL_MS;
        if (dwelt < DRIVEN_DWELL_MS) ringProgress = dwelt / DRIVEN_DWELL_MS;
      }
      lastPosRef.current = pos;
      if (group) { group.style.transform = `translate(${pos.x}px, ${pos.y}px)`; group.style.opacity = '1'; }
      if (ring) {
        if (ringProgress >= 0) {
          const r = easeInOutCubic(ringProgress);
          ring.style.opacity = String((1 - r) * 0.85);
          ring.style.transform = `scale(${0.45 + r * 1.15})`;
        } else { ring.style.opacity = '0'; }
      }
      if (elapsed < DRIVEN_TRAVEL_MS + DRIVEN_DWELL_MS) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [driven, stops.length, width, height]);

  // Walk progress survives payload waves. The same turn gets up to four
  // grounding sends (AX → coarse → refine → verify); each used to restart this
  // effect and re-trace from step 0 — the "marks redraw at random intervals"
  // bug. Now position-only updates flow through stepsRef without touching the
  // walk, and a GROWN step list resumes from the first untraced step.
  const completedStepsRef = useRef(0);
  const walkStartRef = useRef(0);

  // ── Tracing (default): draw each mark by tracing its border, then glide to
  // its label and place it — in order, paced to the narration ──
  useEffect(() => {
    if (driven) return;
    const stepsNow = stepsRef.current;
    const count = stepsNow.length;
    const startK = Math.min(completedStepsRef.current, count);
    if (count === 0 || startK >= count) return;
    if (!walkStartRef.current) walkStartRef.current = performance.now();
    const group = groupRef.current;
    const ring = ringRef.current;
    const glow = glowRef.current;
    let raf = 0;
    let startTs = 0;
    let revealedIdx = -1;

    const stepOf = (k: number): TraceStep => stepsRef.current[k] ?? stepsNow[k];
    const outlineOf = (k: number) => stepOf(k).outline;
    const finalOf = (k: number): CursorStop => stepOf(k).label?.point ?? outlineOf(k)[outlineOf(k).length - 1];
    // Resuming mid-turn: continue from wherever the cursor is instead of
    // re-entering from the screen edge.
    const entry = lastPosRef.current ?? entryPoint(outlineOf(startK)[0], width, height);

    // Phase timeline: each remaining step is travel → trace → (label glide) →
    // hold. Durations are then scaled so the whole remaining walk lands inside
    // what is left of the narration window — this is what keeps marks moving
    // WITH the voice instead of trailing ~3-4s per mark behind it.
    type PhaseKind = 'travel' | 'trace' | 'label' | 'hold';
    const rawPhases: { kind: PhaseKind; k: number; dur: number }[] = [];
    for (let k = startK; k < count; k++) {
      const s = stepOf(k);
      const prevEnd = k === startK ? entry : finalOf(k - 1);
      const o = outlineOf(k);
      rawPhases.push({ kind: 'travel', k, dur: travelMs(distBetween(prevEnd, o[0])) });
      rawPhases.push({ kind: 'trace', k, dur: TRACE_MS });
      if (s.label) rawPhases.push({ kind: 'label', k, dur: travelMs(distBetween(o[o.length - 1], s.label.point)) });
      rawPhases.push({ kind: 'hold', k, dur: HOLD_MS });
    }
    const unscaledTotal = rawPhases.reduce((sum, ph) => sum + ph.dur, 0);
    let paceScale = 1;
    if (paceTotalMs && paceTotalMs > 0 && unscaledTotal > 0) {
      const remainingPace = paceTotalMs - (performance.now() - walkStartRef.current);
      paceScale = Math.min(PACE_SCALE_MAX, Math.max(PACE_SCALE_MIN, remainingPace / unscaledTotal));
    }
    type Phase = { kind: PhaseKind; k: number; start: number; end: number };
    const phases: Phase[] = [];
    let t = 0;
    for (const ph of rawPhases) {
      const dur = ph.dur * paceScale;
      phases.push({ kind: ph.kind, k: ph.k, start: t, end: t + dur });
      t += dur;
    }
    const total = t;
    const reveal = (idx: number) => { if (idx > revealedIdx) { revealedIdx = idx; onStepRef.current?.(idx); } };

    const frame = (ts: number) => {
      if (!startTs) startTs = ts;
      const elapsed = ts - startTs;

      let pos: CursorStop = finalOf(count - 1);
      let ringProgress = -1;
      let travelPulse = 0; // 0..1 sine swell while gliding; 0 while tracing/holding
      for (const ph of phases) {
        if (elapsed > ph.end) {
          // A fully-held step is done for good — a later payload wave resumes
          // after it instead of re-tracing it.
          if (ph.kind === 'hold') completedStepsRef.current = Math.max(completedStepsRef.current, ph.k + 1);
          continue;
        }
        const local = Math.min(1, Math.max(0, (elapsed - ph.start) / (ph.end - ph.start)));
        const prevEnd = ph.k === startK ? entry : finalOf(ph.k - 1);
        const outline = outlineOf(ph.k);
        if (ph.kind === 'travel') {
          pos = quadPoint(prevEnd, outline[0], easeInOutCubic(local));
          travelPulse = Math.sin(local * Math.PI);
        } else if (ph.kind === 'trace') {
          reveal(stepOf(ph.k).shapeIdx);
          pos = pointAlong(outline, local);
        } else if (ph.kind === 'label') {
          const lp = stepOf(ph.k).label;
          if (lp) reveal(lp.idx);
          pos = lp ? quadPoint(outline[outline.length - 1], lp.point, easeInOutCubic(local)) : outline[outline.length - 1];
          if (lp) travelPulse = Math.sin(local * Math.PI);
        } else {
          pos = finalOf(ph.k);
          ringProgress = local;
        }
        break;
      }
      lastPosRef.current = pos;

      const opacity = elapsed > total ? Math.max(0, 1 - (elapsed - total) / FADE_MS) : 1;
      if (group) {
        // Swell around the hotspot (group origin = tip) while in flight.
        const scale = 1 + travelPulse * TRAVEL_SCALE_PEAK;
        group.style.transform = `translate(${pos.x}px, ${pos.y}px) scale(${scale})`;
        group.style.opacity = String(opacity);
      }
      if (glow) glow.style.opacity = String(travelPulse * TRAVEL_GLOW_PEAK);
      if (ring) {
        if (ringProgress >= 0 && ringProgress <= 1) {
          const r = easeInOutCubic(ringProgress);
          ring.style.opacity = String((1 - r) * 0.8);
          ring.style.transform = `scale(${0.5 + r})`;
        } else { ring.style.opacity = '0'; }
      }
      if (elapsed <= total + FADE_MS) {
        raf = requestAnimationFrame(frame);
      } else {
        completedStepsRef.current = Math.max(completedStepsRef.current, count);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [driven, steps.length, width, height, paceTotalMs]);

  const active = driven ? stops.length > 0 : steps.length > 0;
  if (!active) return null;
  const start = driven ? stops[0] : steps[0].outline[0];
  const initialEntry = entryPoint(start, width, height);

  return (
    <g
      ref={groupRef}
      style={{
        transform: `translate(${initialEntry.x}px, ${initialEntry.y}px)`,
        willChange: 'transform, opacity',
      }}
    >
      <circle
        ref={ringRef}
        cx={0}
        cy={0}
        r={24}
        fill="none"
        stroke={color}
        strokeWidth={3}
        style={{ transformBox: 'fill-box', transformOrigin: 'center', opacity: 0 }}
      />
      {/* Soft glow behind the pointer — opacity rises mid-flight (driven by rAF). */}
      <circle
        ref={glowRef}
        cx={4}
        cy={7}
        r={15}
        fill={color}
        style={{ opacity: 0, filter: 'blur(7px)' }}
      />
      {/* macOS-style arrow pointer; hotspot (tip) sits exactly at (0,0). */}
      <path
        d="M0 0 L0 17.5 L4.6 13.4 L7.6 19.8 L10.3 18.5 L7.3 12.2 L13 12 Z"
        fill="#ffffff"
        stroke="#1a1a1a"
        strokeWidth={1.5}
        strokeLinejoin="round"
        style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.45))' }}
      />
    </g>
  );
}

export default LiveCursor;
