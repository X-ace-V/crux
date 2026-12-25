// routes/mcp/shared.ts
// Shared constants, types, state, and helpers used across all MCP route modules.

import { getAnySessionWithClient } from '../../services/session/sessionManager.js';
import { sendSSE } from '../../services/sse.js';
import { createLogger } from '../../utils/logger.js';
import type { SessionState } from '../../state.js';
import { contextModel } from '../../config/modelConfig.js';

export const log = createLogger('MCP');

// ── OAuth Timing ──
export const OAUTH_FLOW_TTL_MS = 15 * 60 * 1000;
export const OAUTH_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

// ── HTTP Request Timeouts ──
export const METADATA_FETCH_TIMEOUT_MS = 5_000;
export const DCR_REQUEST_TIMEOUT_MS = 10_000;
export const TOKEN_EXCHANGE_TIMEOUT_MS = 10_000;
export const MCP_URL_PROBE_TIMEOUT_MS = 8_000;
export const IMAGE_PROXY_TIMEOUT_MS = 10_000;
export const LOCAL_MCP_TIMEOUT_MS = 300_000;
export const DEFAULT_TOKEN_EXPIRY_MS = 3_600_000;

// ── Chrome Bridge Timeouts ──
export const BRIDGE_REQUEST_TIMEOUT_MS = 30_000;
export const BRIDGE_SCREENSHOT_TIMEOUT_MS = 60_000;
export const BRIDGE_PREWARM_TIMEOUT_MS = 25_000;
export const BRIDGE_DELETE_TIMEOUT_MS = 10_000;
export const TOOLS_LIST_CACHE_TTL_MS = 120_000;

// ── Caching ──
export const IMAGE_CACHE_MAX_AGE_SECONDS = 86_400;

// ── Shared Helpers ──

export const getActiveClient = () => {
  const active = getAnySessionWithClient();
  return active?.client ?? null;
};

// ── Tools List Cache ──
// Shared between chromeBridge (read/write) and notifyAgentOfToolChange (invalidate).
// Getter/setter because ES module exports are read-only bindings.
let _toolsListCache: { result: any; timestamp: number } | null = null;
export function getToolsListCache() { return _toolsListCache; }
export function setToolsListCache(value: { result: any; timestamp: number } | null) { _toolsListCache = value; }

export async function notifyAgentOfToolChange(
  activeSession: SessionState,
  mcpId: string,
  mcpName: string,
  action: 'connected' | 'disconnected',
): Promise<void> {
  const client = activeSession.client;
  const opcSessionId = activeSession.opencodeSession?.id;
  if (!client || !opcSessionId) return;

  try {
    let toolList = '';
    if (action === 'connected') {
      try {
        const result = await client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter(toolId => toolId.startsWith(`mcp_${mcpId}_`) || toolId.startsWith(`${mcpId}_`));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable tools:\n${mcpTools.map(tool => `- ${tool}`).join('\n')}`;
        }
      } catch { /* tool.ids() is experimental - proceed without list */ }
    }

    const notificationText = action === 'connected'
      ? `[System] MCP "${mcpName}" has been connected. You now have access to ${mcpName} tools.${toolList}\nUse these tools when the user asks for ${mcpName}-related tasks.`
      : `[System] MCP "${mcpName}" has been disconnected. Its tools are no longer available.`;

    await client.session.prompt({
      path: { id: opcSessionId },
      body: { noReply: true, model: contextModel(activeSession.currentProvider, activeSession.currentModel), parts: [{ type: 'text', text: notificationText }] },
    });
    log.debug(`Agent notified: ${mcpName} ${action}`);
  } catch (err) {
    log.warn(`Failed to notify agent of tool change:`, (err as Error)?.message);
  }

  sendSSE('mcp_tools_changed', { mcpId, action, sessionId: activeSession.sessionId });

  setToolsListCache(null);
}
