// Global single-slot coordinator for the top-center toasts.
//
// ApiKeyToast, WorkspaceToast and BillingToast all render at the same fixed
// `top-0 … pt-14` position with the same z-index. They live in different
// contexts and don't know about each other, so when two are visible at once
// they render on the exact same pixels and visibly overlap.
//
// This module enforces "one toast at a time, newest wins": each toast claims
// the slot while it wants to be visible, and only the most-recently-claimed
// toast actually renders. When that one goes away, the next-most-recent (if it
// is still active) takes the slot. No stacking, no overlap.

import { useEffect, useRef, useSyncExternalStore } from 'react';

let nextId = 1;
let nextSeq = 1;
const claims = new Map<number, number>(); // instanceId -> claim sequence (higher = newer)
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of listeners) l();
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

// Id of the newest active claimant, or 0 if none. Returned as a primitive so
// useSyncExternalStore's Object.is comparison stays stable between renders.
const getTopId = (): number => {
  let winner = 0;
  let best = -1;
  for (const [id, seq] of claims) {
    if (seq > best) {
      best = seq;
      winner = id;
    }
  }
  return winner;
};

/**
 * Returns whether this toast instance should render right now. Pass `active`
 * true while the toast wants to be visible; only the newest active instance
 * across the whole app gets `true`.
 */
export const useToastSlot = (active: boolean): boolean => {
  const idRef = useRef(0);
  if (idRef.current === 0) idRef.current = nextId++;
  const id = idRef.current;

  useEffect(() => {
    if (active) {
      claims.set(id, nextSeq++);
    } else {
      claims.delete(id);
    }
    emit();
    return () => {
      if (claims.delete(id)) emit();
    };
  }, [active, id]);

  const topId = useSyncExternalStore(subscribe, getTopId);
  return active && topId === id;
};
