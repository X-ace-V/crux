import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import rough from 'roughjs';
import {
  primitiveToRough,
  seedFor,
  HAND_FONT,
  DEFAULT_COLOR,
  type AnnotationsPayload,
  type RenderedPrimitive,
} from './lib/annotationRender';
import excalifontUrl from './assets/Excalifont-Regular.woff2';
import LiveCursor from './components/annotation/LiveCursor';

/**
 * Standalone React tree for the Live Assist annotation window — a full-screen
 * transparent, always-click-through, content-protected surface where the
 * assistant's on-screen drawings render. It is intentionally provider-free:
 * no contexts, no API clients, no router. It only listens to two IPC events
 * (render / clear) and paints Excalidraw-style sketchy SVG via Rough.js.
 */

const DRAW_ANIM_MS = 700;
// Ink-draw duration when a mark is traced by the cursor — matches LiveCursor's
// TRACE_MS so the stroke is drawn ON as the pointer moves along it.
const TRACE_DRAW_MS = 1750;

function AnnotationApp() {
  const [payload, setPayload] = useState<AnnotationsPayload | null>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const ttlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generator = useMemo(() => rough.generator(), []);

  useEffect(() => {
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
    const root = document.getElementById('root');
    if (root) root.style.background = 'transparent';
  }, []);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const api = (window as any).electronAPI?.liveAnnotations;
    if (!api) return;
    const offRender = api.onRender?.((p: AnnotationsPayload) => {
      if (!p || !Array.isArray(p.items)) return;
      setPayload(p);
      if (ttlTimerRef.current) clearTimeout(ttlTimerRef.current);
      ttlTimerRef.current = null;
      // ttlMs <= 0 → persistent: marks stay until replaced, erased, an
      // asked-for clear, or a screen change — never a timer.
      if (typeof p.ttlMs === 'number' && p.ttlMs > 0) {
        ttlTimerRef.current = setTimeout(() => setPayload(null), p.ttlMs);
      }
    });
    const offClear = api.onClear?.(() => {
      if (ttlTimerRef.current) clearTimeout(ttlTimerRef.current);
      ttlTimerRef.current = null;
      setPayload(null);
    });
    return () => {
      offRender?.();
      offClear?.();
      if (ttlTimerRef.current) clearTimeout(ttlTimerRef.current);
    };
  }, []);

  // Seeded Rough generation, with per-item reuse across same-turn payload
  // waves. A turn sends up to four full-replacement payloads (AX → coarse →
  // refine → verify); regenerating every item on each wave replaced every SVG
  // path and re-ran the draw animation on marks the user was already looking
  // at. Reusing the rendered primitive when the item is byte-identical keeps
  // unchanged marks perfectly still — only moved/new marks re-render.
  const prevRenderedRef = useRef<{ turnId?: string; keys: string[]; rendered: RenderedPrimitive[] }>({ keys: [], rendered: [] });
  const rendered: RenderedPrimitive[] = useMemo(() => {
    if (!payload) {
      prevRenderedRef.current = { keys: [], rendered: [] };
      return [];
    }
    const prev = prevRenderedRef.current;
    const sameTurn = prev.turnId === payload.turnId;
    const itemKeys = payload.items.map((prim) => `${size.w}x${size.h}:${JSON.stringify(prim)}`);
    const out = payload.items.map((prim, i) => {
      if (sameTurn && prev.keys[i] === itemKeys[i] && prev.rendered[i]) return prev.rendered[i];
      try {
        return primitiveToRough(generator, prim, size.w, size.h, seedFor(i));
      } catch {
        return { drawables: [], texts: [] };
      }
    });
    prevRenderedRef.current = { turnId: payload.turnId, keys: itemKeys, rendered: out };
    return out;
  }, [payload, size, generator]);

  // Tracing reveal: for grounded marks (not the dormant driven walkthrough),
  // each mark stays hidden until the CURSOR reaches it, so it's drawn-on, never
  // popped-in. Free-form sketches and driven payloads show their whole set.
  //
  // The reveal index is tagged with the turn it belongs to: a fresh turn's marks
  // count as un-revealed until its own cursor reveals them, so a new payload can
  // never flash the old turn's reveal index before the cursor starts.
  const traceReveal = !!payload?.guide && !payload?.driven;
  const turnIdRef = useRef(payload?.turnId);
  turnIdRef.current = payload?.turnId;
  const [reveal, setReveal] = useState<{ turn?: string; idx: number }>({ idx: -1 });
  const revealThrough = useCallback((through: number) => {
    setReveal((prev) => {
      const turn = turnIdRef.current;
      return prev.turn === turn ? { turn, idx: Math.max(prev.idx, through) } : { turn, idx: through };
    });
  }, []);
  const activeItem = reveal.turn === payload?.turnId ? reveal.idx : -1;

  return (
    <>
      <style>{`
        @font-face {
          font-family: 'Excalifont';
          src: url('${excalifontUrl}') format('woff2');
          font-display: swap;
        }
        @keyframes la-anno-draw-kf {
          from { stroke-dashoffset: 1; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes la-anno-fade-kf {
          from { opacity: 0; transform: scale(0.92) rotate(-1.5deg); }
          to { opacity: 1; transform: scale(1) rotate(0deg); }
        }
        .la-anno-draw {
          stroke-dasharray: 1;
          stroke-dashoffset: 1;
          animation: la-anno-draw-kf ${DRAW_ANIM_MS}ms ease-out forwards;
        }
        .la-anno-fade {
          opacity: 0;
          transform-box: fill-box;
          transform-origin: center;
          animation: la-anno-fade-kf 260ms ease-out forwards;
        }
      `}</style>
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', background: 'transparent' }}>
        {payload && (
          <svg
            width={size.w}
            height={size.h}
            viewBox={`0 0 ${size.w} ${size.h}`}
            style={{ position: 'absolute', inset: 0, filter: `drop-shadow(0 0 5px ${DEFAULT_COLOR}33)` }}
          >
            {rendered.map((rp, i) => {
              if (traceReveal && i > activeItem) return null;
              const delay = traceReveal ? '0ms' : `${Math.min(i * 130, 1300)}ms`;
              // When traced, the ink draws over the cursor's trace duration.
              const drawDuration = traceReveal ? `${TRACE_DRAW_MS}ms` : undefined;
              return (
                <g key={`${payload.turnId}-${i}`}>
                  {rp.drawables.map((drawable, di) =>
                    generator.toPaths(drawable).map((p, pi) => (
                      <path
                        key={`${di}-${pi}`}
                        d={p.d}
                        stroke={p.stroke}
                        strokeWidth={p.strokeWidth}
                        fill={p.fill && p.fill !== 'none' ? p.fill : 'none'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pathLength={1}
                        className="la-anno-draw"
                        style={{ animationDelay: delay, ...(drawDuration ? { animationDuration: drawDuration } : {}) }}
                      />
                    )),
                  )}
                  {rp.texts.map((t, ti) => (
                    <text
                      key={`t-${ti}`}
                      x={t.x}
                      y={t.y}
                      fontSize={t.size}
                      fontFamily={HAND_FONT}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill={t.color}
                      stroke="rgba(0,0,0,0.65)"
                      strokeWidth={Math.max(3, t.size / 6)}
                      paintOrder="stroke"
                      className="la-anno-fade"
                      style={{ animationDelay: delay }}
                    >
                      {t.text}
                    </text>
                  ))}
                </g>
              );
            })}
            {payload.guide && (
              <LiveCursor
                key={payload.turnId}
                items={payload.items}
                width={size.w}
                height={size.h}
                color={DEFAULT_COLOR}
                paceTotalMs={payload.paceTotalMs}
                driven={payload.driven}
                onStep={revealThrough}
              />
            )}
          </svg>
        )}
      </div>
    </>
  );
}

export default AnnotationApp;
