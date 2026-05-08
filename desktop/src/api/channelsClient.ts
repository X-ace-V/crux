// api/channelsClient.ts
// Channel routes (Telegram / Discord / WhatsApp link admin) are HOSTED-only:
// the bot tokens, webhook URLs, and ChannelLink Postgres table all live
// server-side. The local backend correctly returns 404 for /api/channels/*.
//
// Drop-in replacement for `api.<method>('/channels/...')` — same shape, but
// every call routes through hostedClient so it hits the hosted backend with
// the better-auth session cookie. Just swap the import:
//
//   - import api from '../api/axiosClient';
//   + import { channelsApi as api } from '../api/channelsClient';

import hostedApi from './hostedClient';

const prefix = (path: string): string => `/api${path}`;

export const channelsApi = {
  get:    (path: string, config?: any) => hostedApi.get(prefix(path), config),
  post:   (path: string, body?: any, config?: any) => hostedApi.post(prefix(path), body, config),
  put:    (path: string, body?: any, config?: any) => hostedApi.put(prefix(path), body, config),
  patch:  (path: string, body?: any, config?: any) => hostedApi.patch(prefix(path), body, config),
  delete: (path: string, config?: any) => hostedApi.delete(prefix(path), config),
};

// Cross-component channel-link sync. Settings and the welcome screen each
// fetch /channels/.../link/me on mount, so a Connect/Disconnect on one page
// left the other showing stale state until it remounted. Every connect/
// disconnect callsite dispatches this event; both pages listen and re-fetch.
const CHANNELS_CHANGED_EVENT = 'crux:channels-changed';
export const broadcastChannelsChanged = (): void => {
  window.dispatchEvent(new Event(CHANNELS_CHANGED_EVENT));
};
export const onChannelsChanged = (handler: () => void): (() => void) => {
  window.addEventListener(CHANNELS_CHANGED_EVENT, handler);
  return () => window.removeEventListener(CHANNELS_CHANGED_EVENT, handler);
};
