// routes/sessions/sessions.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import {
  createSession,
  getSession,
  getSessionsPaginated,
  updateSession,
  deleteSession,
  getMessages,
} from '../../services/storage/database.js';
import { stopSession as smStopSession, getSession as smGetSession, stopUserSessions as smStopUserSessions } from '../../services/session/sessionManager.js';
import { getUserPaths } from '../../config.js';
import { createLogger } from '../../utils/logger.js';
import { sanitizeSession } from '../../utils/sanitizeResponse.js';
import { getLastContextUsage } from '../../services/usage/contextUsage.js';
import { isCloudDevice } from '../../config/deviceKind.js';
import { hasActiveCloudPairing } from '../../services/cloud/deviceSync.js';
import {
  queryCloudSessions,
  queryCloudSessionDetail,
  queryCloudSessionDelete,
} from '../../services/cloud/remoteQueryRelay.js';

const log = createLogger('SESSIONS');

// ── Pagination ──
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// Desktop only: whether session reads should also consult the paired cloud
// device. Channel-started chats (telegram/whatsapp/discord/email) live ONLY in
// the cloud device's DB when the user runs in cloud mode — without the merge
// they'd be invisible in the app.
const cloudMergeEnabled = (username: string | undefined): username is string =>
  !!username && !isCloudDevice() && hasActiveCloudPairing(username);

// Sends 403/404 directly and returns null if ownership check fails
const verifyOwnership = async (
  req: FastifyRequest,
  reply: FastifyReply,
  sessionId: string,
) => {
  const session = await getSession(sessionId);
  if (!session) {
    reply.code(404).send({ error: 'Session not found' });
    return null;
  }
  // Sessions store username (slug) as userId, not the CUID
  const userSlug = (req as any).authUser?.slug;
  const userCuid = (req as any).authUser?.id;
  const ownerMissing = !session.userId;
  const userMismatch = session.userId && userSlug && session.userId !== userSlug && session.userId !== userCuid;
  if (ownerMissing || userMismatch) {
    reply.code(403).send({ error: 'Access denied' });
    return null;
  }
  return session;
};

// GET /api/sessions - List sessions (paginated, searchable)
export const listSessionsRoute = async (
  req: FastifyRequest<{ Querystring: { limit?: string; cursor?: string; search?: string } }>,
  reply: FastifyReply
) => {
  try {
    // DB context is set by the global onRequest hook (server.ts) once auth resolves.
    const username = (req as any).authUser?.slug;
    if (!username) {
      return { sessions: [], nextCursor: null, hasMore: false };
    }

    const rawLimit = Math.min(Math.max(parseInt(req.query.limit || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const cursor = req.query.cursor || undefined;
    const search = req.query.search?.trim() || undefined;

    const { sessions, hasMore } = await getSessionsPaginated(rawLimit, username, cursor, search);

    let sessionList = sessions.map((dbSession: any) => ({
      id: dbSession.id,
      title: dbSession.title,
      mode: dbSession.mode,
      folderPath: dbSession.folderPath,
      createdAt: dbSession.createdAt,
      updatedAt: dbSession.updatedAt,
      messageCount: dbSession.messageCount ?? 0,
      firstMessage: dbSession.firstMessage ?? null,
      isActive: !!smGetSession(dbSession.id),
      originChannel: dbSession.originChannel ?? null,
      runtime: dbSession.runtime ?? 'local',
    }));

    // Cursor must come from the LOCAL page — merged-in cloud sessions are not
    // part of the local pagination sequence.
    const nextCursor = hasMore && sessionList.length > 0
      ? sessionList[sessionList.length - 1].createdAt
      : null;

    // First page only: merge in sessions living on the paired cloud device.
    // Cloud-only entries (channel chats, chats from another desktop) are
    // appended as runtime:'cloud'; entries that also exist locally adopt the
    // cloud copy's title/originChannel, which only the cloud device knows.
    if (!cursor && cloudMergeEnabled(username)) {
      const cloudSessions = await queryCloudSessions({ limit: rawLimit, search });
      if (cloudSessions?.length) {
        const localById = new Map(sessionList.map((s) => [s.id, s]));
        const cloudOnly: typeof sessionList = [];
        for (const cs of cloudSessions) {
          const local = localById.get(cs.id);
          if (local) {
            if (!local.title && cs.title) local.title = cs.title;
            if (!local.originChannel && cs.originChannel) local.originChannel = cs.originChannel;
            local.runtime = 'cloud';
          } else {
            cloudOnly.push({
              id: cs.id,
              title: cs.title,
              mode: cs.mode as any,
              folderPath: cs.folderPath,
              createdAt: cs.createdAt,
              updatedAt: cs.updatedAt,
              messageCount: cs.messageCount ?? 0,
              firstMessage: cs.firstMessage ?? null,
              isActive: false,
              originChannel: cs.originChannel ?? null,
              runtime: 'cloud',
            });
          }
        }
        if (cloudOnly.length) {
          sessionList = [...sessionList, ...cloudOnly]
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        }
      }
    }

    return { sessions: sessionList, nextCursor, hasMore };
  } catch (error) {
    log.error('List error:', error);
    return reply.code(500).send({ error: 'Failed to list sessions' });
  }
};

// POST /api/sessions - Create new session
interface CreateSessionBody {
  id: string;
  mode?: 'sandbox' | 'opencode';
  folderPath?: string;
}

export const createSessionRoute = async (
  req: FastifyRequest<{ Body: CreateSessionBody }>,
  reply: FastifyReply
) => {
  const { id, mode = 'sandbox', folderPath = null } = req.body;

  if (!id) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  const username = (req as any).authUser?.slug;
  if (!username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  try {
    const existing = await getSession(id);
    if (existing) {
      return { session: sanitizeSession(existing), created: false };
    }

    const session = await createSession(id, mode, folderPath, null, username);
    return { session: sanitizeSession(session), created: true };
  } catch (error) {
    log.error('Create error:', error);
    return reply.code(500).send({ error: 'Failed to create session' });
  }
};

// GET /api/sessions/:id - Get session with messages
interface SessionParams {
  id: string;
}

export const getSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    // Cloud-runtime sessions: the cloud device's copy is the source of truth
    // (it holds the full history, including turns made from remote channels —
    // the local row is just a relay stub, or absent for channel-started
    // chats). Fall back to the local copy when the cloud is unreachable.
    const username = (req as any).authUser?.slug;
    const local = await getSession(id);
    if ((!local || local.runtime === 'cloud') && cloudMergeEnabled(username)) {
      const remote = await queryCloudSessionDetail(id);
      if (remote) return { session: { ...remote, runtime: 'cloud' } };
    }

    const session = await verifyOwnership(req, reply, id);
    if (!session) return;

    // Attach the latest context-window usage (if this backend has handled a
    // turn for the session this run) so the frontend meter can hydrate on
    // load — no polling endpoint, no resume re-emit. Survives resume because
    // the map outlives SessionState; null after a cold start (acceptable).
    const contextUsage = getLastContextUsage(id);
    // Cumulative session cost — durable (from the sessions.cost column), so it
    // hydrates on load and survives a backend restart, unlike contextUsage.
    return { session: { ...sanitizeSession(session), contextUsage, cost: session.cost ?? 0 } };
  } catch (error) {
    log.error('Get error:', error);
    return reply.code(500).send({ error: 'Failed to get session' });
  }
};

// PATCH /api/sessions/:id - Update session (title, etc.)
interface UpdateSessionBody {
  title?: string;
  mode?: 'sandbox' | 'opencode';
  folderPath?: string;
  opencodeSessionId?: string;
}

export const updateSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams; Body: UpdateSessionBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const updates = req.body;

  try {
    const owned = await verifyOwnership(req, reply, id);
    if (!owned) return;

    const session = await updateSession(id, updates);
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    return { session: sanitizeSession(session) };
  } catch (error) {
    log.error('Update error:', error);
    return reply.code(500).send({ error: 'Failed to update session' });
  }
};

// DELETE /api/sessions/:id - Delete session
export const deleteSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    // Cloud-runtime sessions also (or only) exist on the cloud device —
    // relay the delete there. Cloud-only sessions (channel chats) have no
    // local row at all; the relay result is the whole operation.
    const username = (req as any).authUser?.slug;
    const localForDelete = await getSession(id);
    if ((!localForDelete || localForDelete.runtime === 'cloud') && cloudMergeEnabled(username)) {
      const remoteDeleted = await queryCloudSessionDelete(id);
      if (!localForDelete) {
        if (remoteDeleted) return { success: true };
        return reply.code(502).send({ error: 'Could not reach your Crux Cloud to delete this chat' });
      }
      // Local stub exists too — continue with the normal local cleanup below.
    }

    const owned = await verifyOwnership(req, reply, id);
    if (!owned) return;

    // Resolve the actual sandbox path before stopping the session (which clears state)
    const sessionState = smGetSession(id);
    let actualSandboxPath: string | null = sessionState?.sandboxPath ?? null;

    if (sessionState) {
      await smStopSession(id);
      log.info(`Stopped running session: ${id}`);
    }

    if (!actualSandboxPath) {
      const dbSession = await getSession(id);
      actualSandboxPath = dbSession?.sandboxPath ?? null;
    }

    // Final fallback: reconstruct from session ID (check per-user dir first, then global)
    if (!actualSandboxPath) {
      const username = (req as any).authUser?.slug;
      if (username) {
        const userFallback = path.join(getUserPaths(username).sandboxesDir, id);
        if (fs.existsSync(userFallback)) {
          actualSandboxPath = userFallback;
        }
      }
    }

    if (actualSandboxPath && fs.existsSync(actualSandboxPath)) {
      fs.rmSync(actualSandboxPath, { recursive: true, force: true });
      log.info(`Cleaned up sandbox dir: ${actualSandboxPath}`);
    }

    const deleted = await deleteSession(id);

    if (!deleted) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    return { success: true };
  } catch (error) {
    log.error('Delete error:', error);
    return reply.code(500).send({ error: 'Failed to delete session' });
  }
};

// POST /api/sessions/:id/end - Lightweight cleanup for sendBeacon (tab close)
// sendBeacon sends Content-Type: text/plain, so we don't rely on JSON body parsing.
export const endSessionRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    const sessionState = smGetSession(id);
    if (!sessionState) {
      // Session already cleaned up — that's fine
      return { success: true, alreadyClean: true };
    }

    const userId = (req as any).authUser?.id;
    // Ownership guard: an authenticated caller may only end a session they own.
    // A session with no recorded owner is treated as NOT owned by the caller
    // (deny), closing the hole where any authed user could end an unset-owner
    // session. The genuine unauthenticated boot/beacon case (no caller id) still
    // falls through so tab-close cleanup keeps working.
    if (userId && sessionState.userId !== userId) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    await smStopSession(id);
    log.info(`Session ended via beacon: ${id}`);
    return { success: true };
  } catch (error) {
    log.error('End session error:', error);
    return reply.code(500).send({ error: 'Failed to end session' });
  }
};

// POST /api/sessions/cleanup - Stop ALL running sessions for the authenticated user.
// Designed for sendBeacon on tab close — cleans up every session the user owns,
// not just the one currently displayed. Uses fetch with keepalive:true.
export const cleanupUserSessionsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  try {
    const stopped = await smStopUserSessions(userId);
    log.debug(`Cleanup: stopped ${stopped} session(s)`);
    return { success: true, stopped };
  } catch (error) {
    log.error('Cleanup sessions error:', error);
    return reply.code(500).send({ error: 'Failed to cleanup sessions' });
  }
};

// GET /api/sessions/:id/messages - Get messages only
export const getMessagesRoute = async (
  req: FastifyRequest<{ Params: SessionParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  try {
    // Same cloud-first rule as getSessionRoute — see the comment there.
    const username = (req as any).authUser?.slug;
    const local = await getSession(id);
    if ((!local || local.runtime === 'cloud') && cloudMergeEnabled(username)) {
      const remote = await queryCloudSessionDetail(id);
      if (remote && Array.isArray((remote as any).messages)) {
        return { messages: (remote as any).messages };
      }
    }

    const session = await verifyOwnership(req, reply, id);
    if (!session) return;

    const messages = await getMessages(id);
    return { messages };
  } catch (error) {
    log.error('Get messages error:', error);
    return reply.code(500).send({ error: 'Failed to get messages' });
  }
};
