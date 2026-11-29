// api/channelsClient.ts
// Channels (Telegram / Discord / WhatsApp / Email) run inside the local backend;
// `channelsApi` is the normal local axios client.

import api from './axiosClient';

export const channelsApi = api;

export interface ChannelStatus {
  configured: boolean;
  state: 'off' | 'connecting' | 'connected' | 'error';
  error?: string;
  botUsername?: string;
  paired?: boolean;
  pairedName?: string;
  pairedHandle?: string;
  pairedId?: string;
  address?: string;
  allowlist?: string[];
  phone?: string;
}
export type ChannelsStatus = Partial<Record<'telegram' | 'discord' | 'whatsapp' | 'email', ChannelStatus>>;

export const fetchChannelsStatus = async (): Promise<ChannelsStatus> => (await api.get('/channels/status')).data;

// Cross-component channel sync: every connect/disconnect callsite dispatches
// this event; pages showing channel state listen and re-fetch.
const CHANNELS_CHANGED_EVENT = 'crux:channels-changed';
export const broadcastChannelsChanged = (): void => {
  window.dispatchEvent(new Event(CHANNELS_CHANGED_EVENT));
};
export const onChannelsChanged = (handler: () => void): (() => void) => {
  window.addEventListener(CHANNELS_CHANGED_EVENT, handler);
  return () => window.removeEventListener(CHANNELS_CHANGED_EVENT, handler);
};
