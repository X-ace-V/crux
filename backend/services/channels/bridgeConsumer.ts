// services/channels/bridgeConsumer.ts
// Long-poll SSE consumer that pulls inbound channel messages from hosted
// (/api/channels/bridge/subscribe) and feeds them into the local channel
// pipeline via channelRouter.enqueueBridgedMessage.
//
// This is the device half of the bridge — it runs identically on the
// desktop (Electron) and the cloud container (Docker on the user's VPS);
// hosted tells the two apart by the `device` claim in the JWT.
//
// Delivery acks: we subscribe with ?features=ack, so every channel_message
// carries a deliveryId that must be claimed via POST /bridge/ack BEFORE
// processing. { owner: false } (or a failed ack call) means hosted already
// re-routed the message to the other device — drop it unprocessed. This is
// what keeps a desktop+cloud pair from ever double-replying to one DM.
//
// Lifecycle / reconnect / token rotation logic mirrors localOauthDrain.ts
// intentionally — same primitive, just a different SSE stream and event
// shape. Keep the two in sync if you change one.

import { onBootstrapTokenChange, getBootstrapToken } from '../../auth/localTokenValidator.js';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { isCloudDevice } from '../../config/deviceKind.js';
import { enqueueBridgedMessage } from '../../channels/channelRouter.js';
import { schedulePushCatalog, startCatalogPush, stopCatalogPush } from '../cloud/catalogPush.js';
import { applyConfigSync } from '../cloud/deviceSync.js';
import { handleRemoteChatOnCloud, handleRemoteChatReplyOnDesktop, handleRemoteChatEventOnDesktop } from '../cloud/remoteChatRelay.js';
import { handleRemoteQueryOnCloud, handleRemoteQueryReplyOnDesktop } from '../cloud/remoteQueryRelay.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { opsLog } from '../../utils/opsLog.js';
import type { ChannelMessage } from '../../types/channel.js';

const log = createLogger('CHAN-BRIDGE-LOCAL');

// Operator-log state: announce connected/lost only on TRANSITIONS, never per
// retry — the reconnect loop runs on a backoff and would spam docker logs.
let opsConnected = false;

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
// A 401/403 means hosted rejected our token — fast retries can't fix a bad
// token, they just storm the server. Park long; recovery needs a fresh token
// (desktop: sign in again; cloud: token refresh or re-pair).
const AUTH_REJECTED_BACKOFF_MS = 15 * 60_000;
const OFFLINE_BEACON_TIMEOUT_MS = 1_500;
// Re-push the catalog shortly after each handled message — session titles /
// updatedAt change as conversations run.
const POST_MESSAGE_CATALOG_DELAY_MS = 30_000;

interface BridgeEvent {
  cruxUserId: string;
  username: string;
  msg: ChannelMessage;
  deliveryId?: string;
}

let abortController: AbortController | null = null;
let backoffMs = INITIAL_BACKOFF_MS;
let active = false;
let currentToken: string | null = null;

const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;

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

// ── Delivery ack ──
// Fail-closed: if the ack call itself fails we DROP the message — hosted's
// ack timer is already running and will re-route it; processing without a
// confirmed claim risks a double reply from the other device.
const claimDelivery = async (token: string, deliveryId: string): Promise<boolean> => {
  try {
    const response = await fetch(hostedUrl('/api/channels/bridge/ack'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deliveryId }),
    });
    if (!response.ok) return false;
    const body = await response.json() as { owner?: boolean };
    return body.owner === true;
  } catch (err) {
    log.warn(`ack failed for delivery=${deliveryId}: ${errMsg(err)} - dropping (hosted will re-route)`);
    return false;
  }
};

// Rebuild the file attachment Buffer that JSON flattened on the wire. New
// hosted sends bufferBase64 (see bridge.ts toWireDelivery); a mid-deploy old
// hosted still sends the stringified Buffer ({type:'Buffer',data:[...]}) —
// accept both so version skew never drops media.
const reviveFileAttachment = (msg: ChannelMessage): void => {
  const att = msg.fileAttachment as {
    buffer?: Buffer | { type?: string; data?: number[] };
    bufferBase64?: string;
    mimetype: string;
    filename: string;
  } | undefined;
  if (!att) return;
  if (typeof att.bufferBase64 === 'string') {
    msg.fileAttachment = {
      buffer: Buffer.from(att.bufferBase64, 'base64'),
      mimetype: att.mimetype,
      filename: att.filename,
    };
    return;
  }
  if (att.buffer && !Buffer.isBuffer(att.buffer) && Array.isArray(att.buffer.data)) {
    att.buffer = Buffer.from(att.buffer.data);
  }
};

const handleChannelMessage = (token: string, delivery: BridgeEvent): void => {
  const tag = `[${delivery.msg.channelType}:${delivery.msg.rawMessageId}]`;
  log.info(`SSE channel_message ${tag} from ${delivery.username} (cruxUser=${delivery.cruxUserId})`);
  reviveFileAttachment(delivery.msg);

  const process = () => {
    enqueueBridgedMessage(delivery.msg, delivery.cruxUserId, delivery.username);
    // Session list likely changes after this message — refresh the catalog.
    schedulePushCatalog(POST_MESSAGE_CATALOG_DELAY_MS);
  };

  if (!delivery.deliveryId) {
    // Hosted predates acks (mid-deploy window) — legacy fire-and-forget.
    process();
    return;
  }
  void claimDelivery(token, delivery.deliveryId).then((owner) => {
    if (!owner) {
      log.warn(`${tag} ownership denied (re-routed to the other device) - dropping`);
      return;
    }
    process();
  });
};

const consumeStream = async (token: string): Promise<void> => {
  const claims = verifyLocalToken(token);
  if (!claims) {
    log.warn('bootstrap token is not verifiable; skipping channel-bridge consumer');
    return;
  }

  abortController = new AbortController();
  const url = hostedUrl('/api/channels/bridge/subscribe?features=ack');
  log.info(`opening channel bridge stream → ${url} as ${claims.slug} (userId=${claims.userId} device=${claims.device ?? 'desktop'})`);

  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
    signal: abortController.signal,
  });

  if (!response.ok) {
    const err: Error & { status?: number } = new Error(`channel bridge stream returned ${response.status}`);
    err.status = response.status;
    throw err;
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
            handleChannelMessage(token, JSON.parse(data) as BridgeEvent);
          } catch (err) {
            log.error(`failed to parse channel_message event: ${(err as Error)?.message}`);
          }
        } else if (event === 'config_sync') {
          // Desktop → hosted → here: E2E-encrypted API-key snapshot. Only
          // the cloud device applies these (the desktop IS the source).
          if (isCloudDevice()) {
            try {
              applyConfigSync(JSON.parse(data));
            } catch (err) {
              log.error(`failed to handle config_sync event: ${errMsg(err)}`);
            }
          }
        } else if (event === 'remote_chat') {
          // Desktop → cloud chat prompt — only the cloud device runs it.
          if (isCloudDevice()) {
            try {
              handleRemoteChatOnCloud(JSON.parse(data)).catch((err) => {
                log.error(`failed to handle remote_chat event: ${errMsg(err)}`);
              });
            } catch (err) {
              log.error(`failed to handle remote_chat event: ${errMsg(err)}`);
            }
          }
        } else if (event === 'remote_chat_reply') {
          // Cloud → desktop reply — only the desktop renders it.
          if (!isCloudDevice()) {
            try {
              handleRemoteChatReplyOnDesktop(JSON.parse(data)).catch((err) => {
                log.error(`failed to handle remote_chat_reply event: ${errMsg(err)}`);
              });
            } catch (err) {
              log.error(`failed to handle remote_chat_reply event: ${errMsg(err)}`);
            }
          }
        } else if (event === 'remote_chat_event') {
          // Cloud → desktop live event stream (tool cards, streaming, files,
          // image cards) — only the desktop re-emits it.
          if (!isCloudDevice()) {
            try {
              handleRemoteChatEventOnDesktop(JSON.parse(data));
            } catch (err) {
              log.error(`failed to handle remote_chat_event event: ${errMsg(err)}`);
            }
          }
        } else if (event === 'remote_query') {
          // Desktop → cloud session query (list/detail/delete) — cloud answers.
          if (isCloudDevice()) {
            try {
              handleRemoteQueryOnCloud(JSON.parse(data)).catch((err) => {
                log.error(`failed to handle remote_query event: ${errMsg(err)}`);
              });
            } catch (err) {
              log.error(`failed to handle remote_query event: ${errMsg(err)}`);
            }
          }
        } else if (event === 'remote_query_reply') {
          // Cloud → desktop query result — settles the desktop's pending promise.
          if (!isCloudDevice()) {
            try {
              handleRemoteQueryReplyOnDesktop(JSON.parse(data));
            } catch (err) {
              log.error(`failed to handle remote_query_reply event: ${errMsg(err)}`);
            }
          }
        } else if (event === 'ready') {
          log.info('channel bridge stream ready (hosted accepted subscription)');
          if (!opsConnected) {
            opsConnected = true;
            opsLog('connected - ready to receive messages');
          }
          // Fresh subscription — hosted dropped our previous catalog with the
          // old connection; push the current one.
          schedulePushCatalog();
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
      log.warn('channel bridge stream closed by remote - reconnecting');
      if (opsConnected) {
        opsConnected = false;
        opsLog('connection lost - retrying');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        log.debug('channel bridge stream aborted (token change or shutdown)');
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        log.error(
          `hosted rejected this device's token (${status}) - ` +
          `desktop: sign in again; cloud: re-pair the container. ` +
          `Next attempt in ${AUTH_REJECTED_BACKOFF_MS / 60_000} min`,
        );
        opsConnected = false;
        opsLog('authentication rejected by server - re-pair this device or sign in again');
        // A cloud token near (but not past) expiry can still refresh itself.
        if (isCloudDevice()) {
          const { attemptTokenRefreshNow } = await import('../cloud/cloudBootstrap.js');
          void attemptTokenRefreshNow();
        }
        if (!active || token !== currentToken) return;
        await new Promise((resolve) => setTimeout(resolve, AUTH_REJECTED_BACKOFF_MS));
        continue;
      }
      const cause = err?.cause ? ` (cause: ${err.cause?.code || errMsg(err.cause)})` : '';
      log.warn(`channel bridge stream error: ${errMsg(err)}${cause}; reconnecting in ${backoffMs}ms`);
      if (opsConnected) {
        opsConnected = false;
        opsLog('connection lost - retrying');
      }
    }
    if (!active || token !== currentToken) return;
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  }
};

export const startChannelBridgeConsumer = (): void => {
  if (active) return;
  active = true;
  startCatalogPush();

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
  stopCatalogPush();
  if (abortController) {
    try { abortController.abort(); } catch { /* already aborted */ }
    abortController = null;
  }
};

/**
 * Best-effort "going offline" beacon, fired during graceful shutdown (app
 * quit / container stop). Hosted drops this device's subscriber immediately
 * so the next channel message fails over with zero wait instead of riding
 * the ack timeout. Hard-capped — shutdown must never hang on the network.
 */
export const sendOfflineBeacon = async (): Promise<void> => {
  const token = getBootstrapToken();
  if (!token) return;
  try {
    await fetch(hostedUrl('/api/channels/bridge/offline'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: '{}',
      signal: AbortSignal.timeout(OFFLINE_BEACON_TIMEOUT_MS),
    });
    log.info('offline beacon sent');
  } catch {
    /* hosted will notice via the dropped socket / ack timeout instead */
  }
};
