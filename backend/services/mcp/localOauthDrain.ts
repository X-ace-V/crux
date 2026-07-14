// services/mcp/localOauthDrain.ts
// Long-poll SSE consumer that pulls freshly-issued OAuth tokens from hosted
// (/api/mcp/oauth/drain) and persists them encrypted in the per-user SQLite
// mcp_connections table.
//
// Lifecycle:
//   - Subscribes to bootstrap-token changes via onBootstrapTokenChange.
//   - When a token arrives → open SSE with Bearer auth.
//   - When token clears (sign-out) → abort the SSE connection.
//   - When token changes (different user) → abort + reopen with new token.
//   - On network error → exponential backoff up to 30s, retry forever as
//     long as a bootstrap token is installed.
//
// Implementation notes:
//   - Uses globalThis.fetch (Node 22 built-in via undici) with manual chunked
//     SSE parsing. Avoids adding @microsoft/fetch-event-source as a dep.
//   - Per-user SQLite scoping: each delivery is written under
//     runWithUserDb(slug) so the active() lookup resolves to the right
//     connection regardless of what the rest of the process is doing.

import { runWithUserDb } from '../storage/database.js';
import { saveConnectorAuthData, markConnectorConnected } from './connectors.js';
import { notifyConnectorsChanged } from '../cloud/deviceSync.js';
import { onBootstrapTokenChange } from '../../auth/localTokenValidator.js';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('OAUTH-DRAIN-LOCAL');

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
// 401/403 = hosted rejected our token; fast retries just storm the server.
// Mirrors bridgeConsumer's auth-rejected parking.
const AUTH_REJECTED_BACKOFF_MS = 15 * 60_000;

interface DeliveryEvent {
  mcpId: string;
  payload: Record<string, unknown>;
  accountEmail?: string | null;
}

let abortController: AbortController | null = null;
let backoffMs = INITIAL_BACKOFF_MS;
let active = false;

const persistDelivery = async (slug: string, userId: string, delivery: DeliveryEvent): Promise<void> => {
  await runWithUserDb(slug, async () => {
    await saveConnectorAuthData(userId, delivery.mcpId, delivery.payload);
    await markConnectorConnected(userId, delivery.mcpId, delivery.accountEmail ?? undefined);
  });
  // Mirror the freshly-stored connector to the paired cloud device.
  notifyConnectorsChanged(slug);
  log.info(`stored OAuth delivery for ${delivery.mcpId} (user ${slug})`);
};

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
      if (line.startsWith(':')) continue; // comment / heartbeat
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
    log.warn('bootstrap token is not verifiable; skipping drain consumer');
    return;
  }
  const { userId, slug } = claims;

  abortController = new AbortController();
  const url = `${HOSTED_URL.replace(/\/$/, '')}/api/mcp/oauth/drain`;
  log.info(`opening drain stream → ${url}`);

  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
    signal: abortController.signal,
  });

  if (!response.ok) {
    const err: Error & { status?: number } = new Error(`drain stream returned ${response.status}`);
    err.status = response.status;
    throw err;
  }
  if (!response.body) {
    throw new Error('drain stream has no body');
  }

  // Reset backoff on successful connect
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
        if (event === 'oauth_delivery') {
          try {
            const delivery: DeliveryEvent = JSON.parse(data);
            void persistDelivery(slug, userId, delivery).catch((err) => {
              log.error(`failed to persist delivery for ${delivery.mcpId}:`, (err as Error)?.message);
            });
          } catch (err) {
            log.error('failed to parse oauth_delivery event:', (err as Error)?.message);
          }
        } else if (event === 'ready') {
          log.debug('drain stream ready');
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
      log.warn('drain stream closed by remote - reconnecting');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        log.debug('drain stream aborted (token change or shutdown)');
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        log.error(`hosted rejected this device's token (${status}) - re-authenticate to restore connector sync; next attempt in ${AUTH_REJECTED_BACKOFF_MS / 60_000} min`);
        if (!active || token !== currentToken) return;
        await new Promise((resolve) => setTimeout(resolve, AUTH_REJECTED_BACKOFF_MS));
        continue;
      }
      const cause = err?.cause ? ` (cause: ${err.cause?.code || errMsg(err.cause)})` : '';
      log.warn(`drain stream error: ${errMsg(err)}${cause}; reconnecting in ${backoffMs}ms`);
    }
    if (!active || token !== currentToken) return;
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  }
};

let currentToken: string | null = null;

export const startLocalOauthDrain = (): void => {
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

export const stopLocalOauthDrain = (): void => {
  active = false;
  if (abortController) {
    try { abortController.abort(); } catch { /* already aborted */ }
    abortController = null;
  }
};
