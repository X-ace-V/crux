// channels/channelRouter.local-stub.ts
// Local-bundle replacement for channelRouter.ts. The real channel router
// holds Telegram/Discord/WhatsApp adapter state, knows how to translate
// incoming channel messages into Crux sessions, and forwards SSE events
// to channel adapters. None of this runs on a user's PC — channels are
// hosted-only, with delivery to the local backend planned for Phase 6
// (C35) via SSE long-poll from hosted.
//
// Swapped in at build time by esbuild.local.cjs's onResolve plugin.

import type { SessionState } from '../state.js';

// Adapter interface — kept minimal, matches what callers expect to find
// declared. Stub adapter map is always empty.
export interface ChannelAdapter {
  channelType: string;
  shutdown(): Promise<void>;
}

export type ChannelType = 'telegram' | 'discord' | 'whatsapp';

export const markSessionNeedsTitle = (_sessionId: string): void => { /* no-op */ };
export const clearSessionBuffer = (_sessionId: string): number => 0;
export const registerAdapter = (_adapter: ChannelAdapter): void => { /* no-op */ };
export const getAdapter = (_channelType: ChannelType): ChannelAdapter | undefined => undefined;
export const removeAdapter = (_channelType: ChannelType): void => { /* no-op */ };
export const onSessionIdle = async (_sessionState: SessionState): Promise<void> => { /* no-op */ };
