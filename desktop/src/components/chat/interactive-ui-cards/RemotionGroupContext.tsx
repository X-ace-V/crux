// Coordinates sibling Remotion cards within ONE assistant message.
//
// The agent often fires several `remotion_create_video` calls in a single turn —
// some produce a real, compilable video, others are junk/duplicate/broken (e.g.
// a stray title-as-a-file, or code with a syntax error). Each call renders its
// own card. This registry lets every card report its final outcome ('success' =
// a video rendered, 'error' = it ended in a compile/runtime/empty state), so a
// FAILED card can hide itself whenever a SIBLING in the same message succeeded —
// the user then sees only the working video(s). If every card fails, none have a
// successful sibling, so the error still surfaces.
//
// Scope is per-message: MessageBubble wraps each assistant message in its own
// provider, so cards only ever coordinate with true siblings.

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type RemotionStatus = 'success' | 'error';

interface RemotionGroupValue {
  report: (id: string, status: RemotionStatus) => void;
  clear: (id: string) => void;
  hasOtherSuccess: (id: string) => boolean;
}

const RemotionGroupContext = createContext<RemotionGroupValue | null>(null);

export function RemotionGroupProvider({ children }: { children: ReactNode }) {
  const [statuses, setStatuses] = useState<Record<string, RemotionStatus>>({});

  const report = useCallback((id: string, status: RemotionStatus) => {
    setStatuses((prev) => (prev[id] === status ? prev : { ...prev, [id]: status }));
  }, []);

  const clear = useCallback((id: string) => {
    setStatuses((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const hasOtherSuccess = useCallback(
    (id: string) => Object.entries(statuses).some(([k, v]) => k !== id && v === 'success'),
    [statuses],
  );

  return (
    <RemotionGroupContext.Provider value={{ report, clear, hasOtherSuccess }}>
      {children}
    </RemotionGroupContext.Provider>
  );
}

export function useRemotionGroup() {
  return useContext(RemotionGroupContext);
}
