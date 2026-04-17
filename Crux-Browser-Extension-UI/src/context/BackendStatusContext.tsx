// context/BackendStatusContext.tsx
// Polls the local backend's /api/health and exposes a simple online/offline
// signal to the rest of the UI. The banner + any future "is the app running"
// gates read from this single source.
//
// Cadence:
//   - online  → 30s (heartbeat, backend is stable)
//   - offline →  5s (user is waiting for the app to come back)
// A recheck() helper is exposed so the banner's "Retry" button can probe
// on demand without waiting for the next scheduled tick.
//
// Fires a `backend-online` window event on offline→online transitions so
// ChatContext can re-load engines without needing a direct dependency on
// this provider.

import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react';
import { probeBackendHealth } from '../lib/backendHealth';

interface BackendStatus {
  /** null = first probe hasn't completed yet; true/false once known. */
  online: boolean | null;
  checking: boolean;
  recheck: () => Promise<void>;
}

const Context = createContext<BackendStatus>(null!);

const ONLINE_INTERVAL_MS = 30_000;
const OFFLINE_INTERVAL_MS = 5_000;

export function BackendStatusProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);

  // Tick loop reads the latest online value via ref so we don't need to
  // re-run the useEffect every time the state changes.
  const onlineRef = useRef<boolean | null>(null);
  onlineRef.current = online;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const runProbe = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setChecking(true);
    try {
      const result = await probeBackendHealth();
      if (!mountedRef.current) return;
      const wasOnline = onlineRef.current;
      setOnline(result);
      if (wasOnline === false && result === true) {
        window.dispatchEvent(new Event('backend-online'));
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const tick = async () => {
      if (!mountedRef.current) return;
      await runProbe();
      if (!mountedRef.current) return;
      const delay = onlineRef.current === false ? OFFLINE_INTERVAL_MS : ONLINE_INTERVAL_MS;
      timerRef.current = setTimeout(tick, delay);
    };

    tick();

    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [runProbe]);

  const recheck = useCallback(async () => {
    await runProbe();
  }, [runProbe]);

  return (
    <Context.Provider value={{ online, checking, recheck }}>
      {children}
    </Context.Provider>
  );
}

export function useBackendStatus() {
  return useContext(Context);
}
