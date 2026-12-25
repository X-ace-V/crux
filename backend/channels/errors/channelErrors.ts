// channels/errors/channelErrors.ts

import { sendSSE } from '../../services/sse.js';
import type { ChannelType, ChannelErrorCode, ChannelErrorPayload } from '../../types/channel.js';

export type { ChannelErrorCode, ChannelErrorPayload };

const ERROR_MESSAGES: Record<ChannelErrorCode, { message: string; recoverable: boolean }> = {
  CONNECTION_LOST:       { message: 'Connection lost unexpectedly',            recoverable: true },
  LOGGED_OUT:            { message: 'Session logged out',                      recoverable: false },
  AUTH_FAILED:           { message: 'Authentication failed',                   recoverable: false },
  QR_TIMEOUT:            { message: 'QR code expired without scan',            recoverable: true },
  MAX_RECONNECT:         { message: 'Connection lost - max retries reached',   recoverable: false },
  SEND_FAILED:           { message: 'Failed to send message',                  recoverable: true },
  MEDIA_DOWNLOAD_FAILED: { message: 'Failed to download media',               recoverable: true },
  MEDIA_TOO_LARGE:       { message: 'File exceeds size limit',                recoverable: true },
  UNSUPPORTED_MEDIA:     { message: 'Unsupported media format',               recoverable: true },
  RATE_LIMITED:          { message: 'Rate limit hit - retrying shortly',       recoverable: true },
  SESSION_FAILED:        { message: 'Failed to initialize AI session',         recoverable: true },
  BOT_POLLING_ERROR:     { message: 'Bot polling error',                       recoverable: true },
  INIT_FAILED:           { message: 'Failed to initialize channel',            recoverable: false },
  SESSION_REPLACED:      { message: 'Session taken over by another device',    recoverable: false },
  VERSION_REJECTED:      { message: 'WhatsApp refused this version of Crux. Update Crux.', recoverable: false },
};

export const sendChannelError = (
  channel: ChannelType,
  code: ChannelErrorCode,
  message?: string,
  recoverable?: boolean,
): void => {
  const defaults = ERROR_MESSAGES[code];
  const payload: ChannelErrorPayload = {
    code,
    channel,
    message: message ?? defaults.message,
    recoverable: recoverable ?? defaults.recoverable,
  };
  sendSSE('channel_error', payload);
};
