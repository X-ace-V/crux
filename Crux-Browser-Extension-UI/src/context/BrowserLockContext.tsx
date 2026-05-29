// context/BrowserLockContext.tsx
// Polls the local backend's chrome-browser health for the shared browser-control
// lock and exposes whether the desktop app currently holds it. The busy banner
// and the composer read from this single source so the extension can't fire a
// browser action the backend would only reject with browser_busy.
//
// Gated on BackendStatus.online so we don't spam failing fetches (and churn the
// cached local port) while the desktop app is down.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchJSON } from '../lib/api';
import { useBackendStatus } from './BackendStatusContext';

interface ChromeHealth {
  extensionConnected?: boolean;
  lock?: { owner: 'desktop' | 'extension'; sessionId: string; label: string } | null;
}

interface BrowserLockState {
  /** True while the desktop app holds the browser-control lock. */
  busyByDesktop: boolean;
}

const Context = createContext<BrowserLockState>({ busyByDesktop: false });

const POLL_INTERVAL_MS = 4000;

export function BrowserLockProvider({ children }: { children: ReactNode }) {
  const { online } = useBackendStatus();
  const [busyByDesktop, setBusyByDesktop] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (online !== true) {
      setBusyByDesktop(false);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      try {
        const health = await fetchJSON<ChromeHealth>('GET', '/api/mcp/chrome-browser/health');
        if (mountedRef.current) setBusyByDesktop(health.lock?.owner === 'desktop');
      } catch {
        if (mountedRef.current) setBusyByDesktop(false);
      }
      if (mountedRef.current) timer = setTimeout(tick, POLL_INTERVAL_MS);
    };
    tick();

    return () => {
      mountedRef.current = false;
      if (timer) clearTimeout(timer);
    };
  }, [online]);

  return <Context.Provider value={{ busyByDesktop }}>{children}</Context.Provider>;
}

export function useBrowserLock() {
  return useContext(Context);
}
