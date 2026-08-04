// listeners/bashApproval.ts
//
// Per-session bash approval gate for the desktop app + overlay surfaces.
//
// Sessions spawned with `bashGated: true` run opencode with `bash: 'ask'`, so
// every bash command opencode wants to run first arrives here as a
// `permission.asked` event instead of executing. What happens next depends on
// the session's live `bashMode`:
//
//   • full_access → reply 'once' immediately; the command runs, no prompt.
//   • no_access   → push a `bash_approval` SSE to the UI (input bar / overlay
//                   pill), await the user's Allow/Deny, then reply 'once'/'reject'.
//
// The same request/await primitive (`requestBashApproval`) also gates the fenced
// local-model path, which executes bash directly in this process (see
// fencedAgentLoop.ts) and never goes through opencode.
import type { SessionState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('BASH_APPROVAL');

// Safety net: a bash command left un-answered auto-denies after this window so a
// walked-away user never wedges a run forever. Deny (not allow) is the safe end.
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

// opencode's `permission.asked` event payload (anomalyco fork). `id` is the
// requestID used in the reply route; `type` is the tool key ('bash').
interface PermissionProperties {
  id: string;
  type: string;
  pattern?: string | string[];
  sessionID: string;
  messageID?: string;
  callID?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

// Best-effort human-readable command for the approval prompt. opencode puts the
// command in metadata for bash; fall back to the pattern, then the title.
const extractCommand = (props: PermissionProperties): string => {
  const meta = props.metadata || {};
  const fromMeta = (meta.command ?? meta.cmd ?? meta.arguments) as string | undefined;
  if (typeof fromMeta === 'string' && fromMeta.trim()) return fromMeta.trim();
  if (Array.isArray(props.pattern)) return props.pattern.join(' ');
  if (typeof props.pattern === 'string' && props.pattern.trim()) return props.pattern.trim();
  return props.title?.trim() || 'bash command';
};

/**
 * Register a pending approval and wait for the user's decision. Resolves to
 * `true` (allow) or `false` (deny). Used by both the opencode permission handler
 * and the fenced-loop shell path. Idempotent per `approvalId`.
 */
export const requestBashApproval = (
  sessionState: SessionState,
  approvalId: string,
  command: string,
  kind: string = 'bash',
): Promise<boolean> => {
  return new Promise<boolean>((resolve) => {
    // Guard against a duplicate event for the same permission id: resolve the
    // prior pending entry as deny and replace it so we never leak a deferred.
    const existing = sessionState.pendingBashApprovals.get(approvalId);
    if (existing) {
      clearTimeout(existing.timeout);
      existing.resolve('deny');
      sessionState.pendingBashApprovals.delete(approvalId);
    }

    const timeout = setTimeout(() => {
      const entry = sessionState.pendingBashApprovals.get(approvalId);
      if (!entry) return;
      log.info(`Bash approval ${approvalId} timed out → deny (session ${sessionState.sessionId})`);
      sessionState.pendingBashApprovals.delete(approvalId);
      sendSSE('bash_approval_resolved', {
        sessionId: sessionState.sessionId,
        approvalId,
        decision: 'deny',
        reason: 'timeout',
      });
      resolve(false);
    }, APPROVAL_TIMEOUT_MS);

    sessionState.pendingBashApprovals.set(approvalId, {
      resolve: (decision) => resolve(decision === 'allow'),
      timeout,
    });

    sendSSE('bash_approval', {
      sessionId: sessionState.sessionId,
      approvalId,
      command,
      kind,
    });
    log.info(`Bash approval requested (session ${sessionState.sessionId}, id ${approvalId}): ${command}`);
  });
};

/**
 * Resolve a pending approval from a user's Allow/Deny click (the POST route),
 * from a mode switch to full_access, or from session teardown. No-op if the id
 * is unknown (already resolved / timed out / never gated).
 */
export const resolveBashApproval = (
  sessionState: SessionState,
  approvalId: string,
  decision: 'allow' | 'deny',
): boolean => {
  const entry = sessionState.pendingBashApprovals.get(approvalId);
  if (!entry) return false;
  clearTimeout(entry.timeout);
  sessionState.pendingBashApprovals.delete(approvalId);
  entry.resolve(decision);
  sendSSE('bash_approval_resolved', {
    sessionId: sessionState.sessionId,
    approvalId,
    decision,
  });
  return true;
};

/** Resolve every pending approval with one decision (mode switch / teardown). */
export const resolveAllBashApprovals = (
  sessionState: SessionState,
  decision: 'allow' | 'deny',
): void => {
  for (const approvalId of Array.from(sessionState.pendingBashApprovals.keys())) {
    resolveBashApproval(sessionState, approvalId, decision);
  }
};

/**
 * Handle opencode's `permission.asked` event for a bash command. Decides
 * whether to run immediately or prompt, then replies to opencode with
 * 'once' (allow this run) or 'reject' (deny). Non-bash permissions and
 * non-gated sessions are auto-allowed so nothing can ever hang the agent.
 */
export const handlePermissionAsked = async (
  properties: PermissionProperties,
  sessionState: SessionState,
): Promise<void> => {
  // Reply via the upstream "respond" route the fork keeps:
  // POST /session/{sessionID}/permissions/{permissionID} { response }.
  // (The fork's other /permission/{requestID}/reply route takes a `message`,
  // not a decision — using it returns HTTP 400.)
  const reply = async (response: 'once' | 'reject'): Promise<void> => {
    if (!sessionState.client) return;
    try {
      await sessionState.client.postSessionIdPermissionsPermissionId({
        path: { id: properties.sessionID, permissionID: properties.id },
        body: { response },
      });
    } catch (err) {
      log.error(`Failed to reply '${response}' to permission ${properties.id}:`, err);
    }
  };

  // Gated sessions set BOTH bash and external_directory (sandbox) to 'ask', so
  // asks arrive for commands and outside-workspace paths alike — we gate on
  // `bashGated`, not the `type` string, so full_access flows every kind and
  // no_access prompts for every kind. A non-gated session should never emit
  // this, but auto-allow if it somehow does so nothing can hang.
  if (!sessionState.bashGated) {
    await reply('once');
    return;
  }

  if (sessionState.bashMode === 'full_access') {
    await reply('once');
    return;
  }

  // no_access: prompt the user and honour their Allow/Deny.
  const command = extractCommand(properties);
  const allowed = await requestBashApproval(sessionState, properties.id, command, properties.type);
  await reply(allowed ? 'once' : 'reject');
};
