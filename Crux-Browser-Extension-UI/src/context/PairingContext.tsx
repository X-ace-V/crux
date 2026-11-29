import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { getLocalToken, pairWithDesktop, clearLocalToken, UNPAIRED_EVENT } from '../lib/localToken';

export const PAIRED_EVENT = 'crux-paired';

interface PairingContextValue {
  isPaired: boolean;
  isLoading: boolean;
  isPairing: boolean;
  error: string | null;
  /** Call from a click handler: opens the desktop app's approval prompt. */
  pair: () => Promise<void>;
  unpair: () => Promise<void>;
}

const PairingContext = createContext<PairingContextValue>(null!);

export function PairingProvider({ children }: { children: ReactNode }) {
  const [isPaired, setIsPaired] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isPairing, setIsPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getLocalToken().then((token) => setIsPaired(!!token)).finally(() => setIsLoading(false));
    const onUnpaired = () => setIsPaired(false);
    window.addEventListener(UNPAIRED_EVENT, onUnpaired);
    return () => window.removeEventListener(UNPAIRED_EVENT, onUnpaired);
  }, []);

  const pair = useCallback(async () => {
    setError(null);
    setIsPairing(true);
    try {
      const token = await pairWithDesktop();
      if (!token) {
        setError('Not connected. Make sure the Crux desktop app is running, then click Connect and approve the prompt in the app.');
        return;
      }
      setIsPaired(true);
      window.dispatchEvent(new Event(PAIRED_EVENT));
    } finally {
      setIsPairing(false);
    }
  }, []);

  const unpair = useCallback(() => clearLocalToken(), []);

  return (
    <PairingContext.Provider value={{ isPaired, isLoading, isPairing, error, pair, unpair }}>
      {children}
    </PairingContext.Provider>
  );
}

export function usePairing() {
  return useContext(PairingContext);
}
