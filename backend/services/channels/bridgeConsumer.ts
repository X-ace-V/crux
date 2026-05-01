// services/channels/bridgeConsumer.ts
// Long-poll SSE consumer that pulls inbound channel messages from hosted
// (/api/channels/bridge/subscribe) and feeds them into the local channel
// pipeline via channelRouter.enqueueBridgedMessage.
//
// This is the local half of the bridge. Hosted bot adapters receive a
// Discord/Telegram/WhatsApp DM, look up which Crux user it belongs to, and
// push it to a per-user queue. The user's local Crux app is subscribed
// here, picks up the event, runs the AI pipeline against the user's actual
// files / API keys / opencode session, and POSTs the response back via
// RemoteChannelAdapter (which hits /api/channels/bridge/reply).
//
// Lifecycle / reconnect / token rotation logic mirrors localOauthDrain.ts
// intentionally — same primitive, just a different SSE stream and event
// shape. Keep the two in sync if you change one.

import { onBootstrapTokenChange } from '../../auth/localTokenValidator.js';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { enqueueBridgedMessage } from '../../channels/channelRouter.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import type { ChannelMessage } from '../../types/channel.js';

const log = createLogger('CHAN-BRIDGE-LOCAL');

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

interface BridgeEvent {
  cruxUserId: string;
  username: string;
  msg: ChannelMessage;
}

let abortController: AbortController | null = null;
let backoffMs = INITIAL_BACKOFF_MS;
let active = false;
let currentToken: string | null = null;

const parseSseChunk = (
  buffer: string,
  onEvent: (event: string, data: string) => void,
): string => {
  const records = buffer.split(/\n\n/);
  const incomplete = records.pop() ?? '';
  for (const record of records) {
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of record.split(/\n/)) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) onEvent(event, dataLines.join('\n'));
  }
  return incomplete;
};

const consumeStream = async (token: string): Promise<void> => {
  const claims = verifyLocalToken(token);
  if (!claims) {
    log.warn('bootstrap token is not verifiable; skipping channel-bridge consumer');
    return;
  }

  abortController = new AbortController();
  const url = `${HOSTED_URL.replace(/\/$/, '')}/api/channels/bridge/subscribe`;
  log.info(`opening channel bridge stream → ${url} as ${claims.slug} (userId=${claims.userId})`); // [trace]

  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
    signal: abortController.signal,
  });

  if (!response.ok) {
    throw new Error(`channel bridge stream returned ${response.status}`);
  }
  if (!response.body) {
    throw new Error('channel bridge stream has no body');
  }

  backoffMs = INITIAL_BACKOFF_MS;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = parseSseChunk(buffer, (event, data) => {
        if (event === 'channel_message') {
          try {
            const delivery: BridgeEvent = JSON.parse(data);
            log.info(`SSE channel_message [${delivery.msg.channelType}:${delivery.msg.rawMessageId}] from ${delivery.username} (cruxUser=${delivery.cruxUserId})`); // [trace]
            // Restore Buffer instance if a fileAttachment came along — JSON
            // serialized it as base64 (or {type: 'Buffer', data: [...]}).
            // For the v0 wire format we don't relay binary inbound media yet,
            // so this is a no-op guard for the typical text path.
            enqueueBridgedMessage(delivery.msg, delivery.cruxUserId, delivery.username);
          } catch (err) {
            log.error(`failed to parse channel_message event: ${(err as Error)?.message}`);
          }
        } else if (event === 'ready') {
          log.info('channel bridge stream ready (hosted accepted subscription)'); // [trace]
        }
      });
    }
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
};

const runConsumerLoop = async (token: string): Promise<void> => {
  while (active && token === currentToken) {
    try {
      await consumeStream(token);
      log.warn('channel bridge stream closed by remote — reconnecting');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        log.debug('channel bridge stream aborted (token change or shutdown)');
        return;
      }
      const cause = err?.cause ? ` (cause: ${err.cause?.code || errMsg(err.cause)})` : '';
      log.warn(`channel bridge stream error: ${errMsg(err)}${cause}; reconnecting in ${backoffMs}ms`);
    }
    if (!active || token !== currentToken) return;
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  }
};

export const startChannelBridgeConsumer = (): void => {
  if (active) return;
  active = true;

  onBootstrapTokenChange((token) => {
    currentToken = token;
    if (abortController) {
      try { abortController.abort(); } catch { /* already aborted */ }
      abortController = null;
    }
    if (token) {
      backoffMs = INITIAL_BACKOFF_MS;
      void runConsumerLoop(token);
    }
  });
};

export const stopChannelBridgeConsumer = (): void => {
  active = false;
  if (abortController) {
    try { abortController.abort(); } catch { /* already aborted */ }
    abortController = null;
  }
};
