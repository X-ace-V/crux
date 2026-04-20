import { useCallback, useEffect, useState } from 'react';
import { getItem, setItem } from '../utils/userStorage';

const STORAGE_KEY = 'overlay_blur_level';
export const OVERLAY_BLUR_MIN = 0;
export const OVERLAY_BLUR_MAX = 60;
export const OVERLAY_BLUR_DEFAULT = 28;

function readStored(): number {
  const raw = getItem(STORAGE_KEY);
  if (raw === null) return OVERLAY_BLUR_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return OVERLAY_BLUR_DEFAULT;
  return Math.min(OVERLAY_BLUR_MAX, Math.max(OVERLAY_BLUR_MIN, n));
}

// Alpha bounds — floor renders a solidly legible light frost at slider=0;
// ceiling is fully opaque at max so content completely occludes the
// desktop behind.
const TINT_ALPHA_MIN = 0.68;
const TINT_ALPHA_MAX = 1.0;

// Fake-frost gradient/highlight strength floor — keeps some specular +
// refraction character at slider=0 so every position reads as glass.
const FROST_STRENGTH_MIN = 0.3;
const FROST_STRENGTH_MAX = 1.0;

// Smoothstep ease-in-out — endpoints move slowly, the middle of the
// slider travels fast. Feels more precise at the ends where users want
// to nail "just barely frosted" or "fully solid", and snappier through
// the forgiving middle range.
const ease = (t: number): number => t * t * (3 - 2 * t);

function applyToRoot(px: number): void {
  const root = document.documentElement;
  root.style.setProperty('--overlay-blur', `${px}px`);
  const t = (px - OVERLAY_BLUR_MIN) / (OVERLAY_BLUR_MAX - OVERLAY_BLUR_MIN);
  const e = ease(t);
  const strength = FROST_STRENGTH_MIN + e * (FROST_STRENGTH_MAX - FROST_STRENGTH_MIN);
  root.style.setProperty('--overlay-frost-strength', strength.toFixed(3));
  const tintAlpha = TINT_ALPHA_MIN + e * (TINT_ALPHA_MAX - TINT_ALPHA_MIN);
  root.style.setProperty('--overlay-tint-alpha', tintAlpha.toFixed(3));
}

export function useOverlayBlur() {
  const [blur, setBlurState] = useState<number>(() => readStored());

  useEffect(() => {
    applyToRoot(blur);
  }, [blur]);

  const setBlur = useCallback((next: number) => {
    const clamped = Math.min(OVERLAY_BLUR_MAX, Math.max(OVERLAY_BLUR_MIN, Math.round(next)));
    setBlurState(clamped);
    setItem(STORAGE_KEY, String(clamped));
  }, []);

  return [blur, setBlur] as const;
}
