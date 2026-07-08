// services/cloud/remoteChatRelay.ts
// Device-side half of the desktop↔cloud chat relay (hosted half:
// routes/cloud/relay.ts). The same module loads on BOTH the desktop and the
// cloud container; the bridge consumer dispatches the two SSE events by role:
//
//   desktop ← 'remote_chat_reply' : persist the assistant text locally and
//             re-emit the exact SSE events the renderer already consumes, so the
//             cloud reply shows up in the open chat like any local turn.
//   cloud   ← 'remote_chat'       : run the prompt through the local chat
//             pipeline (loopback /api/chat) and relay the reply back on idle.

import { getBootstrapToken } from '../../auth/localTokenValidator.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { sendSSE, setSseForwarder } from '../sse.js';
import { isCloudDevice } from '../../config/deviceKind.js';
import { runWithPinnedUserDb, getSession, updateAssistantMessage, updateSession } from '../storage/database.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('REMOTE-CHAT');

const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;
const loopbackUrl = (p: string): string => `http://127.0.0.1:${process.env.CRUX_BACKEND_PORT || '47561'}${p}`;

// ── Desktop side ───────────────────────────────────────────────────────────

// ownerCruxUserId: the authed user's cruxUserId (authUser.id), stamped onto
// every re-emitted SSE event so the events.ts per-user filter can attribute a
// cloud turn to its owner — the desktop has no live globalState.sessions entry
// for a cloud session, so without this stamp the filter would drop the owner's
// own replies.
interface PendingDesktopChat { sessionId: string; assistantMessageId: string; username: string; ownerCruxUserId: string; }
const pendingDesktop = new Map<string, PendingDesktopChat>();

// Desktop: requestIds that have delivered ≥1 live event from the cloud. When a
// request is in here, the final remote_chat_reply must NOT re-synthesize the
// turn (the live events already rendered it) — it only closes out the turn.
const liveStreamedRequests = new Set<string>();

// Desktop: if the cloud stops sending events/reply for a turn (it went offline
// mid-response), the chat spinner would otherwise hang forever. A heartbeat
// timeout — re-armed on every forwarded event — surfaces a disconnect error and
// ends the turn. Long but bounded, so a legitimately slow turn won't false-trip.
const PENDING_IDLE_TIMEOUT_MS = 180_000;
const pendingTimers = new Map<string, NodeJS.Timeout>();

const clearPendingTimeout = (requestId: string): void => {
  const t = pendingTimers.get(requestId);
  if (t) { clearTimeout(t); pendingTimers.delete(requestId); }
};

const failPendingChat = (requestId: string): void => {
  clearPendingTimeout(requestId);
  const pending = pendingDesktop.get(requestId);
  if (!pending) return;
  pendingDesktop.delete(requestId);
  liveStreamedRequests.delete(requestId);
  log.warn(`remote chat ${requestId} idle-timed-out — assuming the cloud disconnected`);
  const ownerCruxUserId = pending.ownerCruxUserId;
  sendSSE('error', {
    sessionId: pending.sessionId,
    message: 'Crux Cloud disconnected. The response did not complete. Start your cloud device and try again.',
    ...(ownerCruxUserId && { ownerCruxUserId }),
  });
  sendSSE('session_idle', { idle: true, sessionId: pending.sessionId, ...(ownerCruxUserId && { ownerCruxUserId }) });
};

/** (Re)arm the idle timeout for an in-flight turn — only while it's still pending. */
const armPendingTimeout = (requestId: string): void => {
  if (!pendingDesktop.has(requestId)) return;
  clearPendingTimeout(requestId);
  const t = setTimeout(() => failPendingChat(requestId), PENDING_IDLE_TIMEOUT_MS);
  t.unref?.();
  pendingTimers.set(requestId, t);
};

/** Desktop: remember a relayed turn so the matching reply can be rendered. */
export const registerPendingCloudChat = (requestId: string, info: PendingDesktopChat): void => {
  pendingDesktop.set(requestId, info);
  armPendingTimeout(requestId);
};

/** Desktop: abandon a pending turn (e.g. the relay never delivered) — no error. */
export const cancelPendingCloudChat = (requestId: string): void => {
  clearPendingTimeout(requestId);
  pendingDesktop.delete(requestId);
  liveStreamedRequests.delete(requestId);
};

/**
 * Desktop: a live event arrived from the cloud mid-turn. Re-emit it verbatim on
 * this device's own SSE stream so the renderer consumes it exactly like a local
 * turn — tool cards, reasoning, real streaming text, file changes, image cards.
 * No messageId remap: the assistant bubble adopts whatever id the stream carries
 * (the desktop's POST only got {status:'relayed'}, never a fixed id), and a
 * reload pulls the same history from the cloud, so the two always agree.
 */
export const handleRemoteChatEventOnDesktop = (data: {
  requestId: string;
  sessionId: string;
  eventType: string;
  data?: unknown;
}): void => {
  if (!data?.eventType) return;
  if (data.requestId) {
    liveStreamedRequests.add(data.requestId);
    armPendingTimeout(data.requestId); // heartbeat: the turn is still alive
  }
  // Stamp the owner so the events.ts per-user filter delivers this to the owner
  // even though the cloud session isn't in the desktop's live session map.
  const ownerCruxUserId = pendingDesktop.get(data.requestId)?.ownerCruxUserId;
  const payload = (data.data ?? {}) as Record<string, unknown>;
  sendSSE(data.eventType, ownerCruxUserId ? { ...payload, ownerCruxUserId } : payload);
};

/** Desktop → hosted: forward the prompt to the user's cloud device. */
export const relayChatToCloud = async (payload: {
  requestId: string;
  sessionId: string;
  message: string;
  model: string;
  provider: string;
  images?: Array<{ id: string; name?: string }>;
}): Promise<{ delivered: boolean; reason?: string }> => {
  const token = getBootstrapToken();
  if (!token) return { delivered: false, reason: 'no-token' };
  try {
    const res = await fetch(hostedUrl('/api/cloud/relay/chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { delivered: false, reason: `http-${res.status}` };
    return await res.json() as { delivered: boolean; reason?: string };
  } catch (err) {
    log.warn(`relayChatToCloud failed: ${errMsg(err)}`);
    return { delivered: false, reason: 'network' };
  }
};

/**
 * Desktop: a reply arrived from the cloud. Persist it to the local DB and
 * re-emit the renderer's normal turn-completion SSE events (agent_stream →
 * message_complete → session_idle) so it appears in the open chat.
 */
export const handleRemoteChatReplyOnDesktop = async (data: {
  requestId: string;
  sessionId: string;
  status: 'done' | 'error';
  text?: string;
  error?: string;
  title?: string;
}): Promise<void> => {
  const pending = pendingDesktop.get(data.requestId);
  pendingDesktop.delete(data.requestId);
  clearPendingTimeout(data.requestId);
  // Did live events already render this turn? If so we skip synthesis and only
  // close it out — the cloud's session_idle is the single event NOT forwarded
  // (its pendingCloud entry is cleared just before that event fires).
  const live = liveStreamedRequests.delete(data.requestId);
  const sessionId = pending?.sessionId ?? data.sessionId;
  const username = pending?.username;
  if (!username) {
    log.warn(`remote_chat_reply for unknown request ${data.requestId} - dropping`);
    return;
  }
  const ownerCruxUserId = pending?.ownerCruxUserId;
  // Stamp the owner onto every re-emitted event (cloud sessions aren't in the
  // desktop's live session map, so the events.ts filter attributes by this).
  const owned = <T extends Record<string, unknown>>(payload: T): T =>
    (ownerCruxUserId ? { ...payload, ownerCruxUserId } : payload);
  const assistantMessageId = pending?.assistantMessageId ?? `assistant-${data.requestId}`;

  await runWithPinnedUserDb(username, async () => {
    if (data.status === 'error') {
      sendSSE('error', owned({ sessionId, message: data.error || 'Cloud agent failed to reply' }));
      sendSSE('session_idle', owned({ idle: true, sessionId }));
      return;
    }
    const text = data.text ?? '';
    // Persist the final text to the local stub — this is the offline fallback
    // copy (when the cloud is reachable, reload pulls the full history from it).
    await updateAssistantMessage(sessionId, assistantMessageId, text).catch((err) => {
      log.warn(`failed to persist assistant message for request ${data.requestId}`, err);
    });
    // Title generated on the cloud device — mirror it into the local session
    // row so the sidebar/tab pick it up like a local chat. Replies carry the
    // title on every turn; only persist/announce an actual change. When live,
    // the forwarded session_updated already updated the UI — just persist.
    if (data.title) {
      const localSession = await getSession(sessionId).catch(() => null);
      if (localSession && localSession.title !== data.title) {
        await updateSession(sessionId, { title: data.title }).catch(() => {});
        if (!live) sendSSE('session_updated', owned({ sessionId, title: data.title }));
      }
    }

    if (live) {
      // Live events already streamed the text, tool cards and message_complete.
      // Only the closing session_idle is missing — emit it to stop the spinner.
      sendSSE('session_idle', owned({ idle: true, sessionId }));
      return;
    }

    // Fallback: no live events arrived (bridge slow/unavailable). Synthesize the
    // whole turn from the final text, exactly as the original text-only relay.
    const partId = `${assistantMessageId}-text`;
    sendSSE('agent_stream', owned({
      id: partId,
      messageId: assistantMessageId,
      sessionId,
      text,
      delta: text,
      isNew: true,
      contentType: 'text',
      streamStatus: 'start',
      thinkingComplete: true,
    }));
    sendSSE('message_complete', owned({
      id: assistantMessageId,
      sessionId,
      role: 'assistant',
      contentType: 'system',
      streamStatus: 'complete',
      agent: 'build',
    }));
    sendSSE('session_idle', owned({ idle: true, sessionId }));
  }).catch((err) => log.error(`handleRemoteChatReplyOnDesktop: ${errMsg(err)}`));
};

// ── Cloud side ─────────────────────────────────────────────────────────────

const pendingCloud = new Map<string, { requestId: string }>(); // keyed by sessionId

// ── Cloud → desktop live event forwarding ──
// Event types we never forward — local-only noise the desktop renderer either
// ignores or generates itself.
const NON_FORWARDED_EVENTS = new Set(['log', 'system', 'replay_complete', 'replay_stale']);

interface ForwardItem { requestId: string; sessionId: string; eventType: string; data: unknown; }
let forwardQueue: ForwardItem[] = [];
let flushingForward = false;

/**
 * Drain the forward queue FIFO so the desktop receives events in order. Streaming
 * text snapshots (agent_stream/agent_reasoning carry the FULL accumulated text)
 * are coalesced on enqueue, so a slow uplink collapses the backlog instead of
 * piling up — keeping live streaming close to real time.
 */
const flushForwardQueue = async (): Promise<void> => {
  if (flushingForward) return;
  flushingForward = true;
  try {
    while (forwardQueue.length) {
      const item = forwardQueue.shift()!;
      const token = getBootstrapToken();
      if (!token) continue;
      try {
        await fetch(hostedUrl('/api/cloud/relay/event'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(item),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (err) {
        log.debug(`relay event ${item.eventType} failed: ${errMsg(err)}`);
      }
    }
  } finally {
    flushingForward = false;
  }
};

const enqueueForward = (item: ForwardItem): void => {
  // Coalesce a still-queued older snapshot of the same streaming part — only the
  // latest full-text value matters for display.
  if (item.eventType === 'agent_stream' || item.eventType === 'agent_reasoning') {
    const partId = (item.data as { id?: string } | null)?.id;
    if (partId) {
      const idx = forwardQueue.findIndex(
        (q) => q.eventType === item.eventType && (q.data as { id?: string } | null)?.id === partId,
      );
      if (idx >= 0) {
        forwardQueue[idx] = item;
        void flushForwardQueue();
        return;
      }
    }
  }
  forwardQueue.push(item);
  void flushForwardQueue();
};

/** Cloud SSE forwarder: mirror in-flight remote-chat events back to the desktop. */
const cloudEventForwarder = (eventType: string, eventData: unknown): void => {
  if (NON_FORWARDED_EVENTS.has(eventType)) return;
  const sessionId = (eventData as { sessionId?: string } | null)?.sessionId;
  if (!sessionId) return;
  const pending = pendingCloud.get(sessionId);
  if (!pending) return;
  enqueueForward({ requestId: pending.requestId, sessionId, eventType, data: eventData });
};

/** Best-effort wait for the forward queue to drain (capped) before the reply. */
const waitForForwardIdle = async (): Promise<void> => {
  for (let i = 0; i < 60 && (flushingForward || forwardQueue.length > 0); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

// On the cloud device only, mirror the full SSE stream of in-flight remote chats
// back to the desktop. On the desktop pendingCloud is always empty (so the
// forwarder is a no-op there), but we keep registration cloud-only to be sure.
if (isCloudDevice()) {
  setSseForwarder(cloudEventForwarder);
}

/**
 * Cloud: a prompt arrived from the desktop. Run it through the local chat
 * pipeline via loopback /api/chat (runtime:'local' so it never re-relays). The
 * reply is sent back from remoteChatOnSessionIdle() once the turn completes.
 */
export const handleRemoteChatOnCloud = async (data: {
  requestId: string;
  sessionId: string;
  username: string;
  message: string;
  model: string;
  provider: string;
  images?: Array<{ id: string; name?: string }>;
}): Promise<void> => {
  const token = getBootstrapToken();
  if (!token) { log.warn('remote_chat: no bootstrap token on cloud - cannot run'); return; }
  pendingCloud.set(data.sessionId, { requestId: data.requestId });
  log.info(`remote_chat: running session=${data.sessionId} for ${data.username}`);
  try {
    const res = await fetch(loopbackUrl('/api/chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        sessionId: data.sessionId,
        message: data.message,
        model: data.model,
        provider: data.provider,
        agent: 'build',
        images: data.images ?? [],
        runtime: 'local',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      pendingCloud.delete(data.sessionId);
      // Surface the loopback error body so failures are diagnosable instead of a
      // bare status code. Read/parse defensively — this must never throw out of
      // the handler (the catch below is for the fetch, not for logging cleanup).
      let detail = '';
      try {
        const raw = await res.text();
        try {
          const parsed = JSON.parse(raw);
          const msg = typeof parsed?.message === 'string' ? parsed.message : '';
          const errStr = typeof parsed?.error === 'string' ? parsed.error : '';
          detail = msg || errStr || raw;
        } catch {
          detail = raw;
        }
      } catch { /* body unreadable — fall back to status-only */ }
      detail = (detail || '').trim().slice(0, 200);
      const error = detail ? `chat start failed (${res.status}): ${detail}` : `chat start failed (${res.status})`;
      await relayReplyToDesktop({ requestId: data.requestId, sessionId: data.sessionId, status: 'error', error });
    }
  } catch (err) {
    pendingCloud.delete(data.sessionId);
    await relayReplyToDesktop({ requestId: data.requestId, sessionId: data.sessionId, status: 'error', error: errMsg(err) });
  }
};

/** Cloud → hosted: send the assistant reply (or an error) back to the desktop. */
export const relayReplyToDesktop = async (payload: {
  requestId: string;
  sessionId: string;
  status: 'done' | 'error';
  text?: string;
  error?: string;
  title?: string;
}): Promise<void> => {
  const token = getBootstrapToken();
  if (!token) return;
  try {
    await fetch(hostedUrl('/api/cloud/relay/reply'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    log.warn(`relayReplyToDesktop failed: ${errMsg(err)}`);
  }
};

/**
 * Cloud: invoked from the session-idle handler. If this session was started by
 * a desktop remote_chat, read the final assistant text and relay it back.
 * No-op on the desktop (pendingCloud is only populated on the cloud).
 */
export const remoteChatOnSessionIdle = async (sessionId: string, username: string): Promise<void> => {
  const pending = pendingCloud.get(sessionId);
  if (!pending) return;
  pendingCloud.delete(sessionId);
  try {
    const { text, title } = await runWithPinnedUserDb(username, async () => {
      let session = await getSession(sessionId);
      // Title generation is fired alongside the first turn and races it; on a
      // fast first reply give it a short grace window so this reply carries
      // the title back to the desktop. Only on the first turn (≤2 messages) —
      // a long-lived titleless session must not delay every reply.
      for (let i = 0; session && !session.title && session.messages.length <= 2 && i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        session = await getSession(sessionId);
      }
      const lastAssistant = session
        ? [...session.messages].reverse().find((m) => m.role === 'assistant')
        : null;
      return {
        text: (lastAssistant?.content || (lastAssistant as { finalText?: string })?.finalText || '').trim(),
        title: session?.title ?? null,
      };
    });
    // Let any in-flight forwarded events land before the closing reply, so the
    // desktop doesn't get session_idle ahead of the last streaming chunk.
    await waitForForwardIdle();
    await relayReplyToDesktop({
      requestId: pending.requestId,
      sessionId,
      status: 'done',
      text,
      ...(title ? { title } : {}),
    });
  } catch (err) {
    await relayReplyToDesktop({ requestId: pending.requestId, sessionId, status: 'error', error: errMsg(err) });
  }
};
