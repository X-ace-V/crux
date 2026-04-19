// components/overlay/OverlayLiveGlow.tsx
// Decorative halo wrapper that pulses around the Live Assist input pill while
// audio/frame capture is actively flowing. Adapted from a hover-driven
// BorderGlow demo, rewritten to run off a single `active` prop plus a RAF
// loop: edge-proximity eases 0→100 on activate / 100→0 on deactivate, and
// the cursor-angle sweeps continuously while any glow is visible so the
// conic-masked beam orbits the pill.
//
// Cost-wise this renders three blended layers (mesh border, inner wash, outer
// halo) stacked with mix-blend-mode, so only mount it while Live Assist is
// actually on.

import { memo, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import './OverlayLiveGlow.css';

const GLOW_H = 40;
const GLOW_S = 80;
const GLOW_L = 80;
const FADE_IN_MS = 200;
const FADE_OUT_MS = 400;
const ANGLE_PERIOD_MS = 3000;

interface OverlayLiveGlowProps {
  /** True while the pill should glow (capture active). */
  active: boolean;
  children: ReactNode;
  className?: string;
}

const glowVars = (): CSSProperties => {
  const base = `${GLOW_H}deg ${GLOW_S}% ${GLOW_L}%`;
  return {
    ['--glow-color' as string]: `hsl(${base} / 100%)`,
    ['--glow-color-60' as string]: `hsl(${base} / 60%)`,
    ['--glow-color-50' as string]: `hsl(${base} / 50%)`,
    ['--glow-color-40' as string]: `hsl(${base} / 40%)`,
    ['--glow-color-30' as string]: `hsl(${base} / 30%)`,
    ['--glow-color-20' as string]: `hsl(${base} / 20%)`,
    ['--glow-color-10' as string]: `hsl(${base} / 10%)`,
  } as CSSProperties;
};

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

const OverlayLiveGlow = ({ active, children, className = '' }: OverlayLiveGlowProps) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);
  // Persist across re-renders so mid-fade active toggles stay smooth.
  const proximityRef = useRef(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const fadeStart = performance.now();
    const startValue = proximityRef.current;
    const target = active ? 100 : 0;
    const duration = active ? FADE_IN_MS : FADE_OUT_MS;
    const angleStart = fadeStart;

    let stopped = false;
    const tick = (now: number) => {
      if (stopped) return;

      // Proximity ease.
      const tf = duration > 0 ? Math.min((now - fadeStart) / duration, 1) : 1;
      proximityRef.current = startValue + (target - startValue) * easeOutCubic(tf);
      host.style.setProperty('--edge-proximity', proximityRef.current.toFixed(2));

      // Orbit the beam whenever anything is visible.
      if (proximityRef.current > 0.5) {
        const angle = (((now - angleStart) / ANGLE_PERIOD_MS) * 360) % 360;
        host.style.setProperty('--cursor-angle', `${angle.toFixed(2)}deg`);
      }

      // Stop the loop once we've reached a resting state with nothing to animate.
      if (tf >= 1 && (!active && proximityRef.current <= 0.5)) {
        host.style.setProperty('--edge-proximity', '0');
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(rafRef.current);
    };
  }, [active]);

  return (
    <div
      ref={hostRef}
      className={`overlay-live-glow ${className}`}
      style={glowVars()}
    >
      <span className="overlay-live-glow__edge-light" aria-hidden />
      {children}
    </div>
  );
};

export default memo(OverlayLiveGlow);
