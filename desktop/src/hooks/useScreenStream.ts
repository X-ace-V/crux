import { useState, useRef, useEffect, useCallback } from 'react';

/**
 * Hook for continuous screen capture via Electron IPC.
 * Starts/stops a 2-second interval capture loop in the main process
 * and stores the latest frame as a base64 data URL.
 */
export function useScreenStream() {
  const [isStreaming, setIsStreaming] = useState(false);
  const latestFrameRef = useRef<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const startStream = useCallback(() => {
    if (isStreaming) return;
    if (!window.electronAPI?.startScreenStream) return;

    // Listen for incoming frames
    const cleanup = window.electronAPI.onScreenFrame?.((dataUrl: string) => {
      latestFrameRef.current = dataUrl;
    });
    cleanupRef.current = cleanup ?? null;

    window.electronAPI.startScreenStream();
    setIsStreaming(true);
  }, [isStreaming]);

  const stopStream = useCallback(() => {
    if (!isStreaming) return;

    window.electronAPI?.stopScreenStream?.();
    cleanupRef.current?.();
    cleanupRef.current = null;
    latestFrameRef.current = null;
    setIsStreaming(false);
  }, [isStreaming]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      window.electronAPI?.stopScreenStream?.();
      cleanupRef.current?.();
    };
  }, []);

  return {
    isStreaming,
    latestFrameRef,
    startStream,
    stopStream,
  };
}
