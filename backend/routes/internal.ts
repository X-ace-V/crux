// routes/internal.ts
// Internal endpoints consumed by the opencode plugin subprocess — NOT by the
// frontend or external clients. These are called from the same machine via
// localhost so we skip heavy auth and just verify the request is local.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { setBootstrapToken, getBootstrapToken } from '../auth/localTokenValidator.js';
import { verifyLocalToken } from '../auth/jwtKeys.js';
import { HOSTED_URL } from '../config/hostedUrl.js';
import { INTERNAL_API_SECRET } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { getSessionBySpawnId } from '../services/session/sessionManager.js';
import { getConnectedMCPList } from '../services/mcp/mcp.js';
import { runWithUserDb } from '../services/storage/database.js';
import { getMCPAuthConfig, isCustomMCP } from '../services/mcp/mcpAuth.js';
import { connectMcpAndListTools, McpConnectError } from '../services/mcp/sessionMcp.js';
import { notifyAgentOfToolChange } from './mcp/shared.js';
import { sendSSE } from '../services/sse.js';
import { event } from '../services/analytics/index.js';

const log = createLogger('INTERNAL');

// Loopback-only guard. These routes should never be reachable from anywhere
// but 127.0.0.1 / ::1 regardless — the local backend binds only to loopback
// — but defense in depth is cheap. If a caller somehow arrives over a public
// interface we 403 instead of leaking the no-auth behavior.
const isLoopback = (req: FastifyRequest): boolean => {
  const ip = req.ip;
  const ipIsLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (!ipIsLoopback) return false;
  // A same-host reverse proxy can make req.ip read as loopback, so when
  // INTERNAL_API_SECRET is configured we additionally require a matching
  // x-internal-secret header. Left unset in local dev, where loopback suffices.
  if (INTERNAL_API_SECRET && req.headers['x-internal-secret'] !== INTERNAL_API_SECRET) {
    return false;
  }
  return true;
};

// POST /api/internal/set-token
// Body: { token: string }
// Called by the Electron main process (via the renderer after login completes)
// to push the hosted-issued JWT into the running backend so subsequent
// requests can use cachedBootstrapToken without a Bearer header on each call.
// The token is signature-verified here — malformed or forged tokens are
// rejected so a rogue localhost app can't hijack the session.
export const setTokenRoute = async (
  req: FastifyRequest<{ Body: { token?: string } }>,
  reply: FastifyReply,
) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const token = req.body?.token;
  if (typeof token === 'string' && token.length > 0) {
    const claims = verifyLocalToken(token);
    if (!claims) {
      return reply.code(401).send({ error: 'Invalid token signature' });
    }
    setBootstrapToken(token);
    log.info(`Bootstrap token set for user ${claims.slug}`);
    return { ok: true };
  }
  // Empty body / empty string → clear the cached token (sign-out flow)
  setBootstrapToken(null);
  return { ok: true, cleared: true };
};

// GET /api/internal/bridge-debug
// Loopback-only proxy to hosted's /api/channels/bridge/_debug. Reuses the
// already-installed bootstrap JWT so the caller doesn't have to obtain it
// out-of-band. One curl from the user's terminal answers the "is my Crux
// app's SSE listener actually registered on hosted?" question.
export const bridgeDebugRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const token = getBootstrapToken();
  if (!token) {
    return reply.code(409).send({ error: 'No bootstrap token cached - log in via the desktop app first' });
  }
  const url = `${HOSTED_URL.replace(/\/$/, '')}/api/channels/bridge/_debug`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.text();
    reply.code(res.status).type('application/json').send(body);
  } catch (err) {
    reply.code(502).send({ error: 'Failed to reach hosted', detail: (err as Error)?.message });
  }
};

// ── Connector self-service (find_connectors / use_connector plugin tools) ──
//
// The opencode child plugin calls these over loopback to (1) discover which
// connectors the user has ALREADY authenticated, and (2) activate one into the
// live session on demand — mirroring the find_skills/use_skill pattern but for
// MCPs. Connecting reuses the exact per-turn logic in services/mcp/sessionMcp,
// so OAuth token injection / Chrome handling / agent notification are shared
// with the plus-menu path. We never authenticate here: an unauthenticated
// connector is refused and the agent is told to point the user at Settings.

// One-line "use when" routing hints for built-in connectors. Custom MCPs fall
// back to their display name. Kept here (not in the registry) because it's
// purely agent-facing copy, not connection config.
const CONNECTOR_HINTS: Record<string, string> = {
  github: 'GitHub repos, issues, pull requests, code search, CI/Actions.',
  notion: 'Read/write Notion pages, databases, and docs.',
  context7: 'Up-to-date library/framework documentation lookups.',
  canva: 'Create and edit Canva designs.',
  excalidraw: 'Draw and edit Excalidraw diagrams.',
  remotion: 'Programmatic video generation with Remotion.',
  framer: 'Framer site/design operations.',
  'chrome-browser': 'Control the user\'s logged-in Chrome browser (open tabs, click, fill, extract).',
  gmail: 'Google Workspace — Gmail, Calendar, Drive, Docs, Sheets.',
};

const connectorHint = (id: string, name: string): string => CONNECTOR_HINTS[id] || `Use ${name} tools.`;

const resolveSessionFromHeader = (req: FastifyRequest) => {
  // The child sends CRUX_SESSION_ID, which is the spawn-time id (spawnSessionId).
  // After reassignSessionId the map is keyed by the new sessionId, so look up by
  // spawnSessionId — not the current sessionId.
  const sessionId = (req.headers['x-crux-session-id'] as string | undefined) || '';
  if (!sessionId) return { error: 'missing_session', sessionId };
  const sessionState = getSessionBySpawnId(sessionId);
  if (!sessionState) return { error: 'unknown_session', sessionId };
  return { sessionState, sessionId };
};

// GET /api/internal/connectors
// Returns the connectors the current user has authenticated (id + hint), so the
// agent can pick one without preloading every MCP's tools into context.
export const listConnectorsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const { sessionState, error } = resolveSessionFromHeader(req);
  if (error || !sessionState) {
    return reply.code(409).send({ error: error || 'no_session', connectors: [] });
  }

  const { userId, username } = sessionState;
  if (!userId) {
    return reply.send({ connectors: [] });
  }

  try {
    // getConnectedMCPList → isConnectorConnected reads the per-user SQLite DB,
    // which normal routes get from a Fastify hook. This loopback route bypasses
    // that hook, so bind the user DB explicitly for the duration of the call.
    const connected = username
      ? await runWithUserDb(username, () => getConnectedMCPList(userId, username))
      : await getConnectedMCPList(userId, undefined);
    const connectors = connected.map((mcp) => ({
      id: mcp.id,
      name: mcp.name,
      hint: connectorHint(mcp.id, mcp.name),
      active: sessionState.activeMcpIds.has(mcp.id),
    }));
    return reply.send({ connectors });
  } catch (err) {
    log.warn(`listConnectors failed: ${(err as Error)?.message}`);
    return reply.code(500).send({ error: 'list_failed', connectors: [] });
  }
};

// POST /api/internal/connectors/:id/activate
// Activates an already-authenticated connector into the live session and
// returns the tool IDs it exposed. Refuses anything the user hasn't connected.
export const activateConnectorRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const { id } = req.params;
  const { sessionState, error } = resolveSessionFromHeader(req);
  if (error || !sessionState) {
    return reply.code(409).send({ error: error || 'no_session' });
  }

  const { userId, username } = sessionState;
  if (!userId) {
    return reply.code(401).send({ error: 'no_user', message: 'No authenticated user for this session.' });
  }

  const authConfig = getMCPAuthConfig(id);
  if (!authConfig) {
    return reply.code(404).send({ error: 'unknown_connector', message: `Unknown connector: ${id}` });
  }

  // Connector reads (auth state) and the connect path (OAuth token lookup) both
  // touch the per-user SQLite DB. This loopback route bypasses the Fastify hook
  // that binds it, so wrap DB-touching work in runWithUserDb when we have a
  // username. (userId-only sessions fall back to the global path inside.)
  const withDb = <T>(fn: () => Promise<T>): Promise<T> =>
    username ? runWithUserDb(username, fn) : fn();

  // Authenticated-only: the agent can never trigger a fresh login. If the user
  // hasn't connected this in Settings, tell the agent to route them there.
  const connected = await withDb(() => getConnectedMCPList(userId, username ?? undefined));
  const isAuthed = connected.some((mcp) => mcp.id === id);
  if (!isAuthed) {
    return reply.code(403).send({
      error: 'not_authenticated',
      message: `"${authConfig.name}" is not connected. Ask the user to connect it in Settings → Connectors first.`,
    });
  }

  // Already active this turn — no-op, just report tools.
  if (sessionState.activeMcpIds.has(id)) {
    return reply.send({ ok: true, id, name: authConfig.name, alreadyActive: true, tools: [] });
  }

  try {
    const tools = await withDb(() => connectMcpAndListTools(sessionState, id));

    // Visible notice: surface the auto-activation in the chat UI (chip).
    sendSSE('connector_activated', {
      sessionId: sessionState.sessionId,
      id,
      name: authConfig.name,
      source: 'agent',
      isCustom: username ? isCustomMCP(username, id) : false,
    });

    event.record('mcp.connected', { mcp_id: id, mcp_name: authConfig.name, source: 'agent' }, {
      user_id: userId,
      session_id: sessionState.sessionId,
    });

    sessionState.agentActivatedMcpIds.add(id);
    log.info(`Agent activated connector ${id} for session ${sessionState.sessionId} (${tools.length} tools)`);
    return reply.send({ ok: true, id, name: authConfig.name, tools });
  } catch (err) {
    const message = (err as Error)?.message || 'Failed to activate connector';
    // A failed handshake (commonly a stale OAuth token → 401) means the
    // connector is registered in Settings but its authorization no longer
    // works. Tell the agent to have the user reconnect, NOT to keep trying
    // tools that will never exist.
    if (err instanceof McpConnectError && err.authExpired) {
      log.warn(`activateConnector ${id}: auth expired`);
      return reply.code(409).send({
        error: 'auth_expired',
        message: `${authConfig.name}'s connection has expired or was disconnected. Ask the user to reconnect ${authConfig.name} in Settings → Connectors, then try again. Do not attempt to use ${authConfig.name} tools until it is reconnected.`,
      });
    }
    log.warn(`activateConnector ${id} failed: ${message}`);
    return reply.code(500).send({ error: 'activate_failed', message });
  }
};

// POST /api/internal/connectors/:id/deactivate
// Session-scoped counterpart to /activate: disconnects the connector's MCP
// transport from THIS chat and drops it from the active set, so its tools leave
// the model's context window once the agent is done with them. Deliberately does
// NOT clear the user's stored credentials — the connector stays connected in
// Settings and can be re-activated later for free.
export const deactivateConnectorRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  if (!isLoopback(req)) {
    return reply.code(403).send({ error: 'Loopback only' });
  }
  const { id } = req.params;
  const { sessionState, error } = resolveSessionFromHeader(req);
  if (error || !sessionState) {
    return reply.code(409).send({ error: error || 'no_session' });
  }

  const authConfig = getMCPAuthConfig(id);
  const name = authConfig?.name || id;

  // Not active in this chat — nothing to free.
  if (!sessionState.activeMcpIds.has(id)) {
    return reply.send({ ok: true, id, name, alreadyInactive: true });
  }

  try {
    if (sessionState.client) {
      // Best-effort: even if the transport disconnect hiccups, we still drop it
      // from the active set so the agent stops seeing it as available.
      await sessionState.client.mcp.disconnect({ path: { name: id } }).catch(() => {});
    }
    sessionState.activeMcpIds.delete(id);
    sessionState.connectedMcpIds.delete(id);
    sessionState.agentActivatedMcpIds.delete(id);

    // Tells the model its tools are gone + invalidates the tools cache.
    await notifyAgentOfToolChange(sessionState, id, name, 'disconnected');

    sendSSE('connector_deactivated', {
      sessionId: sessionState.sessionId,
      id,
      name,
      source: 'agent',
    });

    log.info(`Agent deactivated connector ${id} for session ${sessionState.sessionId}`);
    return reply.send({ ok: true, id, name });
  } catch (err) {
    const message = (err as Error)?.message || 'Failed to deactivate connector';
    log.warn(`deactivateConnector ${id} failed: ${message}`);
    return reply.code(500).send({ error: 'deactivate_failed', message });
  }
};
