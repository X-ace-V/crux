// Applying a provider key saved after an opencode server started. Kept out of
// sessionManager.ts: the listener import below would pull channelRouter (and
// its module-level interval) into everything that imports the session manager.
import type { SessionState } from '../../state.js';
import { authenticate } from './opencode.js';
import { startEventListener } from '../../listeners/index.js';
import { connectMcpIfNeeded } from '../mcp/sessionMcp.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SESSION_MGR');

// A reset aborts any reply in flight, so wait for every opencode session on this
// server to be idle. shortcut: gives up after IDLE_WAIT_MS and skips the reset (that
// prompt then fails with "key is missing", the next one retries); apply on
// session.idle instead if people hit it.
const IDLE_WAIT_MS = 60_000;
const waitForIdleServer = async (s: SessionState): Promise<boolean> => {
  for (const end = Date.now() + IDLE_WAIT_MS; ; await new Promise((r) => setTimeout(r, 500))) {
    const { data } = await s.client!.session.status();
    if (!Object.values(data ?? {}).some((st) => st.type !== 'idle')) return true;
    if (Date.now() >= end) return false;
  }
};

// opencode loads provider keys once per instance, so a key saved after the
// server started only applies after auth.set + instance.dispose. dispose also
// ends the event stream and drops MCPs added at runtime, so both are restored:
// `resubscribe` reopens the caller's own event stream (the extension has its own).
const applying = new WeakMap<SessionState, Promise<void>>();
export const applyProviderKey = (
  s: SessionState,
  provider: string,
  apiKey: string,
  resubscribe: () => unknown = () => void startEventListener(s),
): Promise<void> => {
  const prev = applying.get(s);
  if (!prev && (!s.client || s.liveKeys?.get(provider) === apiKey)) return Promise.resolve();
  // Single-flight per server: a concurrent caller waits for the reset in progress
  // (a prompt sent mid-reset is aborted), then finds its key live and skips its own.
  const run: Promise<void> = (prev ?? Promise.resolve())
    .then(() => resetWithKey(s, provider, apiKey, resubscribe))
    .finally(() => { if (applying.get(s) === run) applying.delete(s); });
  applying.set(s, run);
  return run;
};

const resetWithKey = async (s: SessionState, provider: string, apiKey: string, resubscribe: () => unknown): Promise<void> => {
  if (!s.client || s.liveKeys?.get(provider) === apiKey) return;
  try {
    if (!(await waitForIdleServer(s))) {
      log.warn(`Not applying the ${provider} key on ${s.sessionId}: a reply is still running`);
      return;
    }
    await authenticate(s, provider, apiKey);
    await s.client.instance.dispose();
    (s.liveKeys ??= new Map()).set(provider, apiKey);
  } catch (err) {
    log.error(`Applying the ${provider} key failed:`, err);
    return;
  }
  const mcps = [...s.activeMcpIds];
  s.activeMcpIds.clear();
  s.connectedMcpIds.clear();
  for (const id of mcps) {
    await connectMcpIfNeeded(s, id).catch((err) => log.warn(`Reconnecting MCP ${id} after key change failed:`, err));
  }
  // The old event stream goes silent after dispose. Resubscribe only after the
  // MCPs are back: a stream opened before they reconnect stays silent too.
  try {
    await resubscribe();
  } catch (err) {
    log.warn(`Resubscribing ${s.sessionId} after key change failed:`, err);
  }
};
