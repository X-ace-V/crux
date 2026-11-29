// settingsCache.ts
// A tiny stale-while-revalidate cache for the Settings screens. It lives at
// module scope (above the React tree), so data survives tab switches and even
// leaving/returning to Settings — a remount becomes an instant cache read
// instead of a re-fetch.
//
// Policy per screen is chosen by the caller via useSettingsResource options:
//   - Static data (profile, providers, connectors, skills, channels): fetched
//     ONCE, then served from cache. It only reloads when the app itself changes
//     it — the save/connect/etc. handler re-runs its load() (which calls
//     setCached) or writes through via mutateResource(). (staleTime: Infinity.)
//   - Time-sensitive data (usage, activity, billing): cache renders instantly,
//     then a background revalidate refreshes it. (revalidate: true or a finite
//     staleTime via useSettingsResource.)
//
// Optional localStorage persistence makes a screen instant even on a cold start:
// the cached value hydrates synchronously, then revalidates per its policy.

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

type Status = 'idle' | 'loading' | 'success' | 'error';

interface Entry<T = unknown> {
  data?: T;
  error?: unknown;
  status: Status;
  fetchedAt: number;
}

// Shared stable default so useSyncExternalStore's snapshot is referentially
// stable for keys that aren't in the store yet (otherwise React loops).
const EMPTY: Entry = { status: 'idle', fetchedAt: 0 };

const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();
const hydrated = new Set<string>();

const PERSIST_PREFIX = 'settingsCache:';

function getEntry(key: string): Entry {
  return store.get(key) ?? EMPTY;
}

function emit(key: string) {
  listeners.get(key)?.forEach((l) => l());
}

function setEntry(key: string, next: Entry, persist?: boolean) {
  store.set(key, next);
  if (persist && next.status === 'success' && next.data !== undefined) {
    try {
      localStorage.setItem(PERSIST_PREFIX + key, JSON.stringify({ data: next.data, fetchedAt: next.fetchedAt }));
    } catch { /* quota / serialization — non-fatal */ }
  }
  emit(key);
}

// Pull a persisted value into the store once, before first read, so the very
// first render already has data. Mutating a plain Map during render is fine —
// it's an external store, not React state — and this is idempotent.
function hydrate(key: string, persist?: boolean) {
  if (!persist || hydrated.has(key) || store.has(key)) return;
  hydrated.add(key);
  try {
    const raw = localStorage.getItem(PERSIST_PREFIX + key);
    if (raw) {
      const { data, fetchedAt } = JSON.parse(raw);
      store.set(key, { data, fetchedAt: fetchedAt || 0, status: 'success' });
    }
  } catch { /* corrupt entry — ignore */ }
}

/** Fetch (or return the in-flight promise) for a key, updating the cache. */
function fetchResource<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts: { force?: boolean; persist?: boolean } = {},
): Promise<T> {
  const existing = inflight.get(key);
  if (existing && !opts.force) return existing as Promise<T>;

  const prev = getEntry(key);
  const hasData = prev.data !== undefined;
  // Keep showing data during a background revalidate; only flip to 'loading'
  // (the spinner state) on a true cold fetch.
  setEntry(key, { ...prev, status: hasData ? 'success' : 'loading' });

  const p = fetcher()
    .then((data) => {
      setEntry(key, { data, error: undefined, status: 'success', fetchedAt: Date.now() }, opts.persist);
      return data;
    })
    .catch((err) => {
      const cur = getEntry(key);
      // A failed revalidate keeps the last-good data; a failed cold fetch errors.
      setEntry(key, { ...cur, error: err, status: cur.data !== undefined ? 'success' : 'error' });
      throw err;
    })
    .finally(() => { inflight.delete(key); });

  inflight.set(key, p);
  return p;
}

/** Write-through update — use after a mutation so the cache stays correct
 *  without a network round-trip. */
export function mutateResource<T>(
  key: string,
  updater: T | ((prev: T | undefined) => T),
  persist?: boolean,
) {
  const prev = getEntry(key).data as T | undefined;
  const data = typeof updater === 'function' ? (updater as (p: T | undefined) => T)(prev) : updater;
  setEntry(key, { data, error: undefined, status: 'success', fetchedAt: Date.now() }, persist);
}

interface UseSettingsResourceOptions {
  /** How long a value stays fresh before a background revalidate. Default:
   *  Infinity (never auto-refetch — pair with mutate/invalidate). */
  staleTime?: number;
  /** Always revalidate in the background on mount (for time-sensitive data). */
  revalidate?: boolean;
  /** Gate fetching (e.g. wait for the user to be known). Default: true. */
  enabled?: boolean;
  /** Persist to localStorage for instant cold-start. Default: false. */
  persist?: boolean;
}

/**
 * Subscribe a component to a cached resource. Renders cached data instantly and
 * fetches only per the policy (cold fetch when empty; background revalidate when
 * stale or `revalidate`). The returned data survives unmount/remount.
 */
export function useSettingsResource<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts: UseSettingsResourceOptions = {},
) {
  const { staleTime = Infinity, revalidate = false, enabled = true, persist = false } = opts;

  hydrate(key, persist);

  const subscribe = useCallback((cb: () => void) => {
    let set = listeners.get(key);
    if (!set) { set = new Set(); listeners.set(key, set); }
    set.add(cb);
    return () => { set!.delete(cb); };
  }, [key]);

  const entry = useSyncExternalStore(subscribe, () => getEntry(key)) as Entry<T>;

  useEffect(() => {
    if (!enabled) return;
    const e = getEntry(key);
    const isStale = Date.now() - e.fetchedAt > staleTime;
    if (e.data === undefined) {
      void fetchResource(key, fetcher, { persist }).catch(() => {});
    } else if (revalidate || isStale) {
      void fetchResource(key, fetcher, { persist }).catch(() => {});
    }
    // fetcher intentionally excluded: callers pass inline closures and the
    // policy (key/enabled) is what should drive (re)fetching.
  }, [key, enabled]);

  const refetch = useCallback(
    () => fetchResource(key, fetcher, { force: true, persist }),
    [key, persist, fetcher],
  );

  return {
    data: entry.data,
    status: entry.status,
    error: entry.error,
    isLoading: entry.status === 'loading' && entry.data === undefined,
    refetch,
  };
}

// ── Imperative helpers for screens that keep their own load()/mutation flow ──
// (they share the same store as useSettingsResource, so a remount reads the
// cached value instantly). Pair these with a "fetch only when cold" mount guard.

/** Read a cached value (hydrating from localStorage first when persisted). */
export function getCached<T>(key: string, persist?: boolean): T | undefined {
  hydrate(key, persist);
  return getEntry(key).data as T | undefined;
}

/** Store a freshly-loaded value (call from the screen's load()/save handler). */
export function setCached<T>(key: string, data: T, persist?: boolean) {
  setEntry(key, { data, error: undefined, status: 'success', fetchedAt: Date.now() }, persist);
}

// ── Persisted UI tab selection ──
// Remembers a Settings section's active sub-tab across unmount/remount WITHIN a
// session. Each section mounts only while it's the open tab, so a plain useState
// resets to its default every time you leave and return; this mirrors the
// selection into the in-memory module store so returning to a section restores
// the tab you were on. It is intentionally NOT persisted to localStorage, so a
// full app restart starts fresh at the default. Local React state still drives
// re-renders; the store is just the in-session copy read on (re)mount.
export function usePersistedTab<T extends string>(key: string, defaultTab: T): [T, (next: T) => void] {
  const [tab, setTab] = useState<T>(() => getCached<T>(key) ?? defaultTab);
  const select = useCallback((next: T) => {
    setTab(next);
    setCached(key, next);
  }, [key]);
  return [tab, select];
}
