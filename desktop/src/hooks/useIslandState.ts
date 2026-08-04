// hooks/useIslandState.ts
import { useEffect, useRef, useState } from 'react';

export type IslandMode = 'expanded' | 'compact';

// Grace period after the pointer leaves before the busy pill folds into the island.
export const COLLAPSE_GRACE_MS = 1500;
// Dwell time over the compact island before it reopens, so a pointer just
// passing across the top of the screen doesn't pop the full pill.
export const HOVER_EXPAND_DELAY_MS = 200;

interface IslandStateArgs {
  /** Docked windowed pill only, false disables the island entirely (detached / legacy). */
  enabled: boolean;
  isBusy: boolean;
  isHovered: boolean;
  /** User has a draft or is typing, never take the input away mid-thought. */
  isInputActive: boolean;
  /** States that need interaction now (bash approval, persona editor). */
  forceExpanded: boolean;
}

/**
 * Dynamic Island state machine for the docked overlay pill.
 * Compacts while the agent works unattended; expands on hover dwell, input
 * activity, forced-interaction states, or the turn completing.
 */
export function useIslandState({ enabled, isBusy, isHovered, isInputActive, forceExpanded }: IslandStateArgs): IslandMode {
  const [mode, setMode] = useState<IslandMode>('expanded');

  const mustExpand = !enabled || forceExpanded || isInputActive;

  useEffect(() => {
    if (mustExpand) setMode('expanded');
  }, [mustExpand]);

  // Turn completion (busy -> idle) reopens the pill so the new answer context
  // and the input are immediately available.
  const prevBusyRef = useRef(isBusy);
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = isBusy;
    if (wasBusy && !isBusy) setMode('expanded');
  }, [isBusy]);

  // Any dependency change re-arms the timer, so hovering back in during the
  // grace period cancels the pending collapse.
  const collapseArmed = enabled && isBusy && !isHovered && !mustExpand && mode === 'expanded';
  useEffect(() => {
    if (!collapseArmed) return;
    const timer = setTimeout(() => setMode('compact'), COLLAPSE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [collapseArmed]);

  const expandArmed = mode === 'compact' && isHovered;
  useEffect(() => {
    if (!expandArmed) return;
    const timer = setTimeout(() => setMode('expanded'), HOVER_EXPAND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [expandArmed]);

  // mustExpand wins synchronously, the effect above only reconciles stored state.
  return mustExpand ? 'expanded' : mode;
}
