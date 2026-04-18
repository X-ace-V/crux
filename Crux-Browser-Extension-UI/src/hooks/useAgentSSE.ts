import { useEffect, useRef, useCallback } from 'react';
import { getLocalBaseUrl, SSE_RECONNECT_DELAY, MAX_SSE_RETRIES } from '../lib/constants';
import { getLocalToken } from '../lib/localToken';
import type { SSEEvent, SSEMessageData, SSEUsageData, SSEStatusData, SSEReasoningData } from '../types/chat';

export interface SSEHandlers {
  onMessage?: (data: SSEMessageData) => void;
  onUsage?: (data: SSEUsageData) => void;
  onStatus?: (data: SSEStatusData) => void;
  onReasoning?: (data: SSEReasoningData) => void;
  onSessionUpdated?: (data: { sessionId: string; title: string }) => void;
  onError?: (data: { error: string }) => void;
  onConnected?: (data: { sessionId: string }) => void;
}

export function useAgentSSE(
  sessionId: string | null,
  handlers: SSEHandlers,
) {
  const esRef = useRef<EventSource | null>(null);
  const retriesRef = useRef(0);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const close = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    retriesRef.current = 0;
  }, []);

  useEffect(() => {
    if (!sessionId) return;

    async function connect() {
      // Resolved per-call so a port change between reconnects is picked up.
      const base = await getLocalBaseUrl();
      // EventSource can't set Authorization headers, so the JWT rides as a
      // query param. localTokenValidator reads token from the query string
      // as a fallback for this exact case.
      const token = await getLocalToken();
      const tokenParam = token ? `?token=${encodeURIComponent(token)}` : '';
      const url = `${base}/agent/chat/${sessionId}/stream${tokenParam}`;
      const es = new EventSource(url, { withCredentials: true });
      esRef.current = es;

      es.onmessage = (event) => {
        try {
          const parsed: SSEEvent = JSON.parse(event.data);
          const h = handlersRef.current;

          switch (parsed.type) {
            case 'connected':
              retriesRef.current = 0;
              h.onConnected?.(parsed.data as { sessionId: string });
              break;
            case 'message':
              h.onMessage?.(parsed.data as SSEMessageData);
              break;
            case 'reasoning':
              h.onReasoning?.(parsed.data as SSEReasoningData);
              break;
            case 'usage':
              h.onUsage?.(parsed.data as SSEUsageData);
              break;
            case 'status':
              h.onStatus?.(parsed.data as SSEStatusData);
              break;
            case 'session_updated':
              h.onSessionUpdated?.(parsed.data as { sessionId: string; title: string });
              break;
            case 'error':
              h.onError?.(parsed.data as { error: string });
              break;
            case 'heartbeat':
              break;
          }
        } catch {
          // ignore parse errors
        }
      };

      es.onerror = () => {
        es.close();
        esRef.current = null;

        if (retriesRef.current < MAX_SSE_RETRIES) {
          retriesRef.current++;
          setTimeout(connect, SSE_RECONNECT_DELAY);
        }
      };
    }

    connect();

    // If the backend went away and came back (BackendStatusContext fires this
    // once per offline→online transition), our 5-retry budget may already be
    // exhausted. Reset it and reconnect so in-flight sessions recover without
    // the user needing to start a new chat.
    const handleBackendOnline = () => {
      retriesRef.current = 0;
      if (esRef.current) {
        try { esRef.current.close(); } catch { /* already closed */ }
        esRef.current = null;
      }
      connect();
    };
    window.addEventListener('backend-online', handleBackendOnline);

    return () => {
      window.removeEventListener('backend-online', handleBackendOnline);
      close();
    };
  }, [sessionId, close]);

  return { close };
}
