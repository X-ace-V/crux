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
import { sendSSE } from '../sse.js';
import { runWithPinnedUserDb, getSession, updateAssistantMessage, updateSession } from '../storage/database.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('REMOTE-CHAT');

const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;
const loopbackUrl = (p: string): string => `http://127.0.0.1:${process.env.CRUX_BACKEND_PORT || '47561'}${p}`;

// ── Desktop side ───────────────────────────────────────────────────────────

interface PendingDesktopChat { sessionId: string; assistantMessageId: string; username: string; }
const pendingDesktop = new Map<string, PendingDesktopChat>();

/** Desktop: remember a relayed turn so the matching reply can be rendered. */
export const registerPendingCloudChat = (requestId: string, info: PendingDesktopChat): void => {
  pendingDesktop.set(requestId, info);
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
  const sessionId = pending?.sessionId ?? data.sessionId;
  const username = pending?.username;
  if (!username) {
    log.warn(`remote_chat_reply for unknown request ${data.requestId} - dropping`);
    return;
  }
  const assistantMessageId = pending?.assistantMessageId ?? `assistant-${data.requestId}`;

  await runWithPinnedUserDb(username, async () => {
    if (data.status === 'error') {
      sendSSE('error', { sessionId, message: data.error || 'Cloud agent failed to reply' });
      sendSSE('session_idle', { idle: true, sessionId });
      return;
    }
    const text = data.text ?? '';
    await updateAssistantMessage(sessionId, assistantMessageId, text).catch(() => {});
    // Title generated on the cloud device — mirror it into the local session
    // row so the sidebar/tab pick it up like a local chat. Replies carry the
    // title on every turn; only persist/announce an actual change.
    if (data.title) {
      const localSession = await getSession(sessionId).catch(() => null);
      if (localSession && localSession.title !== data.title) {
        await updateSession(sessionId, { title: data.title }).catch(() => {});
        sendSSE('session_updated', { sessionId, title: data.title });
      }
    }
    const partId = `${assistantMessageId}-text`;
    sendSSE('agent_stream', {
      id: partId,
      messageId: assistantMessageId,
      sessionId,
      text,
      delta: text,
      isNew: true,
      contentType: 'text',
      streamStatus: 'start',
      thinkingComplete: true,
    });
    sendSSE('message_complete', {
      id: assistantMessageId,
      sessionId,
      role: 'assistant',
      contentType: 'system',
      streamStatus: 'complete',
      agent: 'build',
    });
    sendSSE('session_idle', { idle: true, sessionId });
  }).catch((err) => log.error(`handleRemoteChatReplyOnDesktop: ${errMsg(err)}`));
};

// ── Cloud side ─────────────────────────────────────────────────────────────

const pendingCloud = new Map<string, { requestId: string }>(); // keyed by sessionId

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
      await relayReplyToDesktop({ requestId: data.requestId, sessionId: data.sessionId, status: 'error', error: `chat start failed (${res.status})` });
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
