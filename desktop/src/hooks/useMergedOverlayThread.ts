// src/hooks/useMergedOverlayThread.ts
// One thread view for the overlay: interleaves the typed-agent session's
// messages with the voice (Live Assist) turns by ARRIVAL order, so the user
// reads a single conversation regardless of which lane produced each turn.
//
// Ordering: each message gets a monotonic sequence number the first time it
// is seen. Identity is the messageId when present (voice turns always have
// one); typed-lane messages fall back to their array index, which is stable
// because that list is append-only within a session. This is a display-level
// merge — the two lanes still persist separately until the state-merge phase
// puts them in one session store.

import { useRef, useMemo } from 'react';
import type { Message } from '../types/chat';

export interface MergedOverlayMessage {
  message: Message;
  /** Which lane produced it: the typed agent session or the voice pipeline. */
  source: 'chat' | 'live';
  /** Stable render key. */
  key: string;
}

export const useMergedOverlayThread = (
  chatMessages: Message[],
  liveMessages: Message[],
): MergedOverlayMessage[] => {
  const seqByIdRef = useRef<Map<string, number>>(new Map());
  const nextSeqRef = useRef(0);

  return useMemo(() => {
    const seqById = seqByIdRef.current;
    const claimSeq = (id: string): number => {
      const existing = seqById.get(id);
      if (existing !== undefined) return existing;
      const seq = nextSeqRef.current++;
      seqById.set(id, seq);
      return seq;
    };

    const merged: Array<MergedOverlayMessage & { seq: number }> = [];
    chatMessages.forEach((message, index) => {
      const id = message.messageId ? `chat-${message.messageId}` : `chat-i${index}`;
      merged.push({ message, source: 'chat', key: id, seq: claimSeq(id) });
    });
    liveMessages.forEach((message, index) => {
      const id = message.messageId ? `live-${message.messageId}` : `live-i${index}`;
      merged.push({ message, source: 'live', key: id, seq: claimSeq(id) });
    });
    merged.sort((a, b) => a.seq - b.seq);
    return merged.map((entry) => ({ message: entry.message, source: entry.source, key: entry.key }));
  }, [chatMessages, liveMessages]);
};
