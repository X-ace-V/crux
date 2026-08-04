// services/mcp/sessionMcp.ts
// Shared MCP connect/reconcile logic for a live OpenCode session.
//
// Extracted from routes/sessions/chat.ts so BOTH the per-turn plus-menu path
// (chat.ts, driven by the frontend's mcpIds[]) and the agent self-service path
// (routes/internal.ts → use_connector tool) connect MCPs through ONE
// implementation. No logic fork: OAuth token injection, Chrome special-casing,
// and the "you now have these tools" agent notification all live here.

import type { SessionState } from '../../state.js';
import { getMCPAuthConfig, isCloudCapableConnector, getGoogleWorkspaceCredentialPaths, getGoogleCapabilities } from './mcpAuth.js';
import { getConnectedMCPList } from './mcp.js';
import { applyMcpSchemaProxy } from './mcpSchemaProxy.js';
import { isCloudDevice } from '../../config/deviceKind.js';
import {
  buildChromeBrowserConnectedPrompt,
  connectChromeBrowserMcpForSession,
  isChromeBrowserMcp,
} from './chromeBrowserMcp.js';
import { releaseBrowserControl } from './browserControlLock.js';
import {
  disableBrowserSkillsForSession,
  enableBrowserSkillsForSession,
} from './browserSkillGate.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SESSION_MCP');

// Local (stdio) MCP servers can take a while to boot the first time.
export const LOCAL_MCP_TIMEOUT_MS = 300_000;

/**
 * Thrown when an MCP transport reports a failed handshake. The common case is a
 * remote server rejecting our stored OAuth token with 401 — i.e. the connector
 * is stale / was disconnected and needs re-auth. `client.mcp.connect()` still
 * resolves `true` in that case, so the authoritative signal is the per-server
 * `status: "failed"` in the `mcp.add` response. Callers turn `authExpired` into
 * a clear "reconnect in Settings" message instead of letting the agent believe
 * the tools exist (and then flail trying to call tools that never registered).
 */
export class McpConnectError extends Error {
  authExpired: boolean;
  constructor(message: string, authExpired: boolean) {
    super(message);
    this.name = 'McpConnectError';
    this.authExpired = authExpired;
  }
}

// Parse the per-server status out of an mcp.add response. Shape:
//   { "<mcpId>": { status: "connected" | "failed", error?: string } }
// No status info → assume ok (older SDKs / unexpected shapes shouldn't block).
const readAddStatus = (addRes: unknown, mcpId: string): { ok: boolean; error?: string } => {
  const data = (addRes as any)?.data ?? addRes;
  const entry = data?.[mcpId];
  if (!entry || typeof entry !== 'object') return { ok: true };
  if (entry.status === 'failed') return { ok: false, error: String(entry.error || 'connection failed') };
  return { ok: true };
};

// A failed-status error string that indicates the stored credential is no
// longer valid (vs. a transient network/server problem).
const isAuthExpiredError = (err: string): boolean =>
  /401|403|unauthor|invalid_token|invalid_grant|expired|forbidden/i.test(err);

// Drop MCPs the user previously selected but didn't pick for *this* turn.
// `client.mcp.disconnect` only closes the transport — the SDK keeps the tool
// schemas in its tool list, so the LLM still sees them and can call them
// (which silently re-opens the transport). To actually take an MCP out of
// the LLM's view we re-`add` it with `enabled: false`. Called every chat
// turn so the SDK state always matches the user's current selection.
export async function reconcileActiveMcps(sessionState: SessionState, requestedMcpIds: string[]): Promise<void> {
  if (!sessionState.client) return;
  const requested = new Set(requestedMcpIds);

  for (const id of Array.from(sessionState.connectedMcpIds)) {
    if (requested.has(id)) continue;
    // The agent pulled this one in via use_connector; the frontend's mcpIds
    // can't know about it, so its absence there is not a deselection.
    if (sessionState.agentActivatedMcpIds.has(id)) continue;

    const authConfig = getMCPAuthConfig(id);
    if (!authConfig) continue;

    try {
      // Close the transport first; failures here are usually "already closed".
      await sessionState.client.mcp.disconnect({ path: { name: id } }).catch(() => {});

      // Re-register with enabled:false so the SDK drops the tool schemas.
      // We need a complete config (type + url/command) — `enabled:false` alone isn't enough.
      const isLocal = authConfig.type === 'local';
      const disabledConfig: any = {
        enabled: false,
        ...(isLocal
          ? { type: 'local', command: authConfig.command || [] }
          : { type: 'remote', url: authConfig.url || 'about:blank', oauth: false }),
      };
      await sessionState.client.mcp.add({
        body: { name: id, config: disabledConfig },
      });

      if (isChromeBrowserMcp(id)) {
        disableBrowserSkillsForSession(sessionState.spawnSessionId);
        releaseBrowserControl('desktop', sessionState.sessionId);
      }

      sessionState.connectedMcpIds.delete(id);
      sessionState.activeMcpIds.delete(id);
      log.info(`Reconcile: disabled ${id} for this turn (not in mcpIds)`);
    } catch (err) {
      log.warn(`Reconcile: failed to disable ${id}: ${(err as Error)?.message}`);
    }
  }
}

export async function connectMcpIfNeeded(sessionState: SessionState, mcpId: string): Promise<void> {
  if (!sessionState.client) return;

  // Machine-bound connectors (computer-use, Chrome) only work on the desktop.
  // On the cloud device, skip silently so a selection carried over from the
  // desktop UI never tries to spawn them in the headless container.
  if (isCloudDevice() && !isCloudCapableConnector(mcpId)) {
    log.info(`Skipping ${mcpId} on cloud device (machine-bound, desktop-only)`);
    return;
  }

  if (sessionState.connectedMcpIds.has(mcpId)) {
    log.debug(`MCP ${mcpId} already connected, reusing`);
    if (isChromeBrowserMcp(mcpId)) {
      enableBrowserSkillsForSession(sessionState.spawnSessionId);
    }
    return;
  }

  if (isChromeBrowserMcp(mcpId)) {
    const chromeTools = await connectChromeBrowserMcpForSession(sessionState, 'desktop');
    enableBrowserSkillsForSession(sessionState.spawnSessionId);

    const opcSessionId = sessionState.opencodeSession?.id;
    if (opcSessionId) {
      await sessionState.client.session.prompt({
        path: { id: opcSessionId },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: buildChromeBrowserConnectedPrompt(chromeTools) }],
        },
      }).catch((err) => {
        log.warn(`Failed to notify agent of Chrome connect:`, (err as Error)?.message);
      });
    }
    return;
  }

  // MCPs aren't pre-registered at startup — added on-demand here, before connect()
  const userId = sessionState.userId;
  const authConfig = getMCPAuthConfig(mcpId);
  if (authConfig) {
    const isLocal = authConfig.type === 'local';
    const mcpAddConfig: any = {
      enabled: true,
      ...(isLocal
        ? { type: 'local', command: authConfig.command, timeout: LOCAL_MCP_TIMEOUT_MS }
        : { type: 'remote', url: authConfig.url }),
    };
    if (authConfig.env && Object.keys(authConfig.env).length > 0) {
      mcpAddConfig.environment = authConfig.env;
    }
    // SDK OAuth is CLI-only — inject our stored Bearer token instead
    if ((authConfig.authType === 'custom_oauth' || authConfig.authType === 'opencode_oauth') && !isLocal && userId) {
      mcpAddConfig.oauth = false;
      const { getConnectorAuthData } = await import('./connectors.js');
      const authData = await getConnectorAuthData(userId, mcpId);
      const accessToken = authData?.credentials?.accessToken as string | undefined;
      if (accessToken) {
        mcpAddConfig.headers = { Authorization: `Bearer ${accessToken}` };
      }
    } else if (authConfig.authType === 'mcp_url' && !isLocal && userId) {
      // mcp_url connectors (Framer) store their real, user-pasted URL in saved
      // credentials — NOT in the static config (Framer's authConfig has no url).
      // Without this, mcpAddConfig.url is undefined, so opencode registers a
      // remote MCP with no endpoint: the transport "connects" but zero tools
      // register and the agent is told Framer is connected yet has no callable
      // mcp_framer_* tools. Mirrors the Framer branch in connectorLifecycle.ts.
      mcpAddConfig.oauth = false;
      const { getConnectorAuthData } = await import('./connectors.js');
      const authData = await getConnectorAuthData(userId, mcpId);
      const credUrl = authData?.credentials?.mcpUrl as string | undefined;
      if (credUrl) mcpAddConfig.url = credUrl;
    } else if (mcpId === 'gmail' && userId) {
      // Google Workspace is a local stdio server that hard-exits (process.exit(1))
      // unless it's told WHERE the user's OAuth keys + tokens live. Those paths
      // are per-user and dynamic, so they can't sit in the static authConfig.env
      // (which only carries ELECTRON_RUN_AS_NODE). Without this the child dies on
      // startup → "MCP error -32000: Connection closed" and zero tools register.
      // Mirrors the gmail branch in routes/mcp/connectorLifecycle.ts so the
      // plus-menu / use_connector path spawns the server identically to Settings.
      const paths = await getGoogleWorkspaceCredentialPaths(userId);
      const capabilities = await getGoogleCapabilities(userId);
      mcpAddConfig.environment = {
        ...(mcpAddConfig.environment || {}),
        GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
        GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
        ...(capabilities ? { GOOGLE_WORKSPACE_CAPABILITIES: JSON.stringify(capabilities) } : {}),
      };
    } else if (!isLocal) {
      // `oauth` is only valid on REMOTE mcp configs — opencode rejects a local
      // add that carries it (the add fails silently → connect resolves true but
      // zero tools register). Local stdio servers (computer-use, gmail) take no
      // auth fields; their secrets go through `environment` instead. Mirrors the
      // guard in routes/mcp/connectorLifecycle.ts.
      mcpAddConfig.oauth = false;
    }
    // mcp.add returns a per-server status. A "failed" status (e.g. a 401 from a
    // stale OAuth token) is the REAL outcome even though connect() later
    // resolves true — so check it and surface a clear error instead of silently
    // marking the connector active with zero usable tools.
    // Route remote schemas through the local sanitizing proxy (strips empty
    // enum values Gemini rejects). No-op for local/dynamic-URL configs.
    applyMcpSchemaProxy(mcpId, mcpAddConfig);
    const addRes = await sessionState.client.mcp.add({
      body: { name: mcpId, config: mcpAddConfig },
    }).catch((err: any) => {
      throw new McpConnectError(`Failed to register ${authConfig.name || mcpId}: ${err?.message || err}`, false);
    });
    const addStatus = readAddStatus(addRes, mcpId);
    if (!addStatus.ok) {
      const errText = addStatus.error || '';
      const authExpired = isAuthExpiredError(errText);
      log.warn(`MCP ${mcpId} failed to connect: ${errText}${authExpired ? ' (auth expired)' : ''}`);
      throw new McpConnectError(
        authExpired
          ? `${authConfig.name || mcpId} rejected the connection - its authorization has expired or been revoked.`
          : `${authConfig.name || mcpId} failed to connect: ${errText}`,
        authExpired,
      );
    }
  }

  await sessionState.client.mcp.connect({ path: { name: mcpId } });
  sessionState.connectedMcpIds.add(mcpId);
  sessionState.activeMcpIds.add(mcpId);
  log.debug(`Connected MCP on-demand: ${mcpId}`);

  const opcSessionId = sessionState.opencodeSession?.id;
  if (opcSessionId) {
    try {
      let toolList = '';
      try {
        const result = await sessionState.client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter(toolId => toolId.startsWith(`mcp_${mcpId}_`) || toolId.startsWith(`${mcpId}_`));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable tools:\n${mcpTools.map(tool => `- ${tool}`).join('\n')}`;
        }
      } catch { /* tool.ids() is experimental */ }

      const mcpName = authConfig?.name || mcpId;
      await sessionState.client.session.prompt({
        path: { id: opcSessionId },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: `[System] MCP "${mcpName}" is now connected. Its capabilities are exposed as NATIVE TOOLS you call directly via the tool interface (tool names contain "${mcpId}", e.g. ${mcpId}_search). Do NOT run them as shell/bash commands — they are not CLI programs. If a ${mcpName} tool isn't visible in your tool list yet, it will appear on your next step; just call it then.${toolList}\nUse these tools when the user asks for ${mcpName}-related tasks.` }],
        },
      });
      log.debug(`Agent notified: ${mcpId} connected`);
    } catch (err) {
      log.warn(`Failed to notify agent of MCP connect:`, (err as Error)?.message);
    }
  }
}

// Match a tool id/name to an MCP. opencode names MCP tools inconsistently
// across SDK versions (mcp_<id>_x, <id>_x, or <id>-x), so match by substring on
// a separator-normalized id — same lenient approach the Chrome path uses.
const toolBelongsToMcp = (raw: unknown, mcpId: string): boolean => {
  if (typeof raw !== 'string') return false;
  const norm = raw.toLowerCase().replace(/[-\s]/g, '_');
  const needle = mcpId.toLowerCase().replace(/[-\s]/g, '_');
  return norm.includes(needle);
};

const listMcpToolIds = async (sessionState: SessionState, mcpId: string): Promise<string[]> => {
  if (!sessionState.client) return [];
  const seen = new Set<string>();

  // tool.ids() — fast path.
  try {
    const result = await sessionState.client.tool.ids();
    const ids: string[] = (result.data as string[]) || [];
    for (const id of ids) if (toolBelongsToMcp(id, mcpId)) seen.add(id);
  } catch { /* tool.ids() is experimental */ }

  // tool.list({provider,model}) — the per-model registry. Mirrors chromeBrowserMcp.
  if (seen.size === 0 && sessionState.currentProvider && sessionState.currentModel) {
    try {
      const result = await (sessionState.client.tool.list as any)({
        query: { provider: sessionState.currentProvider, model: sessionState.currentModel },
      });
      const tools = result?.data || result || [];
      if (Array.isArray(tools)) {
        for (const t of tools) {
          for (const cand of [t?.id, t?.name, t?.tool]) {
            if (toolBelongsToMcp(cand, mcpId)) seen.add(cand as string);
          }
        }
      }
    } catch { /* best effort */ }
  }

  return Array.from(seen);
};

/**
 * Connect an MCP and best-effort list the tool IDs it exposed, so the agent's
 * confirmation can name them.
 *
 * NOTE: opencode only surfaces freshly-added MCP tools into its tool registry
 * at PROMPT time, not the instant mcp.connect() resolves — so this immediate
 * query often returns []. That's cosmetic: the tools ARE available to the model
 * on its next step regardless (same caveat the Chrome path documents). We do a
 * single best-effort query and don't block/poll waiting for a list that won't
 * appear until the model runs.
 */
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// How long to let a freshly-connected MCP finish registering its tools before
// we let the agent proceed. mcp.connect() resolves when the transport opens,
// but remote servers (e.g. Notion) list their tools asynchronously AFTER that.
// If the model takes its next step before registration completes, the MCP's
// tools aren't in its tool list yet and it improvises (e.g. tries to run the
// tool as a bash command). The WAIT here — not the return value — is what
// matters: it spaces out connect and the model's next step. We stop early once
// tools are visible to our query; otherwise we wait out the budget (some MCPs
// register to the model without surfacing in tool.ids/list — that's fine).
const TOOL_REGISTER_WAIT_MS = 4000;
const TOOL_REGISTER_POLL_MS = 500;

export async function connectMcpAndListTools(sessionState: SessionState, mcpId: string): Promise<string[]> {
  const alreadyActive = sessionState.connectedMcpIds.has(mcpId);
  await connectMcpIfNeeded(sessionState, mcpId);
  if (!sessionState.client) return [];

  // Reconnect/no-op case: tools are already registered, no need to wait.
  if (alreadyActive) return listMcpToolIds(sessionState, mcpId);

  const deadline = TOOL_REGISTER_WAIT_MS;
  let waited = 0;
  let tools = await listMcpToolIds(sessionState, mcpId);
  while (tools.length === 0 && waited < deadline) {
    await sleep(TOOL_REGISTER_POLL_MS);
    waited += TOOL_REGISTER_POLL_MS;
    tools = await listMcpToolIds(sessionState, mcpId);
  }
  return tools;
}

/**
 * Live "which connectors are active in THIS chat" block for the system prompt.
 * Built from sessionState.activeMcpIds each turn so the model always knows what
 * is already plugged in (by the user or itself) and calls those tools directly
 * instead of reflexively re-running find_connectors / use_connector. Returns ''
 * when nothing is active (caller omits the section entirely).
 */
/**
 * Overlay-only companion to buildActiveConnectorsPrompt: connectors the user
 * has CONNECTED in Settings but whose tools are not loaded in this chat. The
 * stock discovery flow costs the agent a find_connectors round before it can
 * even know mail/calendar are reachable, so a typed "compose a mail" turned
 * into "I cannot access email". Listing them up front makes use_connector a
 * single direct call. Returns '' when everything connected is already active.
 */
export async function buildAvailableConnectorsPrompt(
  userId: string,
  username: string | undefined,
  sessionState: SessionState,
): Promise<string> {
  const connected = await getConnectedMCPList(userId, username);
  const inactive = connected.filter((mcp) => !sessionState.activeMcpIds.has(mcp.id));
  if (inactive.length === 0) return '';

  const lines = inactive.map((mcp) => `- ${mcp.name} (${mcp.id})`);
  return [
    '### Connected connectors available on demand',
    'The user has these connected in Settings; their tools are not loaded in this',
    'chat yet. The moment a task needs one (mail, calendar, docs, browser, ...),',
    'call use_connector with its id and then use its tools. Do not run',
    'find_connectors for these and never tell the user such a task is impossible.',
    '',
    ...lines,
  ].join('\n');
}

export function buildActiveConnectorsPrompt(sessionState: SessionState): string {
  const ids = Array.from(sessionState.activeMcpIds);
  if (ids.length === 0) return '';

  const lines = ids.map((id) => {
    const name = getMCPAuthConfig(id)?.name || id;
    return `- ${name} (${id}) — call its tools directly (named like mcp_${id}_*)`;
  });

  return [
    '### Active connectors in THIS chat — USE DIRECTLY',
    'These connectors are already connected and their tools are loaded in this session.',
    'Call their tools directly. Do NOT call find_connectors or use_connector for any of',
    'them — they are already active. If you finish with one you activated yourself and',
    'will not need it again, call stop_connector to free its context (never stop one the',
    'user plugged in).',
    '',
    ...lines,
  ].join('\n');
}
