// routes/sessions/bashMode.ts
//
// Endpoints backing the per-session bash access control (desktop + overlay):
//   POST /api/sessions/:id/bash-mode     — set no_access | full_access
//   POST /api/sessions/:id/bash-approval — resolve a pending Allow/Deny prompt
//
// Both mirror cancelRoute's session lookup + ownership guard.
import type { FastifyRequest, FastifyReply } from 'fastify';
import { getSession as smGetSession } from '../../services/session/sessionManager.js';
import { resolveBashApproval, resolveAllBashApprovals } from '../../listeners/bashApproval.js';
import type { BashMode } from '../../state.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('BASH_MODE');

const isBashMode = (v: unknown): v is BashMode => v === 'no_access' || v === 'full_access';

interface SessionParams {
  id: string;
}

// Reject if the caller isn't the session's owner. Returns true when denied
// (and has already sent the response).
const denyIfNotOwner = (req: FastifyRequest, reply: FastifyReply, ownerId: string | null): boolean => {
  const callerId = (req as any).authUser?.id;
  if (ownerId && callerId && ownerId !== callerId) {
    reply.code(403).send({ error: 'Access denied' });
    return true;
  }
  return false;
};

interface BashModeBody {
  mode: BashMode;
}

export const bashModeRoute = async (
  req: FastifyRequest<{ Params: SessionParams; Body: BashModeBody }>,
  reply: FastifyReply,
) => {
  const { id: sessionId } = req.params;
  const { mode } = req.body || ({} as BashModeBody);

  if (!isBashMode(mode)) {
    return reply.code(400).send({ error: "mode must be 'no_access' or 'full_access'" });
  }

  const sessionState = smGetSession(sessionId);
  if (!sessionState) {
    return reply.code(404).send({ error: 'No active session found' });
  }
  if (denyIfNotOwner(req, reply, sessionState.userId)) return;

  sessionState.bashMode = mode;
  log.debug(`Bash mode for ${sessionId} → ${mode}`);

  // Switching to full_access clears any prompts already waiting on the user by
  // auto-allowing them, so the run continues without a stale prompt lingering.
  if (mode === 'full_access') {
    resolveAllBashApprovals(sessionState, 'allow');
  }

  return { success: true, mode };
};

interface BashApprovalBody {
  approvalId: string;
  decision: 'allow' | 'deny';
}

export const bashApprovalRoute = async (
  req: FastifyRequest<{ Params: SessionParams; Body: BashApprovalBody }>,
  reply: FastifyReply,
) => {
  const { id: sessionId } = req.params;
  const { approvalId, decision } = req.body || ({} as BashApprovalBody);

  if (!approvalId || (decision !== 'allow' && decision !== 'deny')) {
    return reply.code(400).send({ error: "approvalId and decision ('allow'|'deny') are required" });
  }

  const sessionState = smGetSession(sessionId);
  if (!sessionState) {
    return reply.code(404).send({ error: 'No active session found' });
  }
  if (denyIfNotOwner(req, reply, sessionState.userId)) return;

  // No-op if already resolved (double-click, timed out, other window answered).
  const resolved = resolveBashApproval(sessionState, approvalId, decision);
  return { success: true, resolved };
};
