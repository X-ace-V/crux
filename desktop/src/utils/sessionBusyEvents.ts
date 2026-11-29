export const SESSION_BUSY_CHANGED_EVENT = 'workspace-session-busy-changed';

const busyBySessionId = new Map<string, boolean>();

export function setSessionBusySnapshot(sessionId: string | null | undefined, isBusy: boolean) {
  if (!sessionId) return;

  const previous = busyBySessionId.get(sessionId) ?? false;
  busyBySessionId.set(sessionId, isBusy);

  if (previous === isBusy || typeof window === 'undefined') return;

  window.dispatchEvent(new CustomEvent(SESSION_BUSY_CHANGED_EVENT, {
    detail: { sessionId, isBusy },
  }));
}

export function getSessionBusySnapshot(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false;
  return busyBySessionId.get(sessionId) ?? false;
}

export function clearSessionBusySnapshot(sessionId: string | null | undefined) {
  setSessionBusySnapshot(sessionId, false);
  if (sessionId) busyBySessionId.delete(sessionId);
}

export function clearSessionBusySnapshots() {
  const sessionIds = Array.from(busyBySessionId.keys());
  for (const sessionId of sessionIds) {
    clearSessionBusySnapshot(sessionId);
  }
}
