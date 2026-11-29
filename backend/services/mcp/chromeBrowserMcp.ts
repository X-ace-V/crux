// services/mcp/chromeBrowserMcp.ts
// Registers the Chrome extension bridge as an on-demand OpenCode MCP.

import { PORT } from '../../config.js';
import type { SessionState } from '../../state.js';
import { createLogger } from '../../utils/logger.js';
import { INTERNAL_API_SECRET } from '../../config/env.js';
import { isBridgeAlive, waitForBridge } from './chromeBridge.js';

const log = createLogger('CHROME_MCP');

export const CHROME_BROWSER_MCP_ID = 'chrome-browser';

const EXTENSION_MCP_TIMEOUT_MS = 30_000;
const CHROME_VISIBLE_TOOL_LOOKUP_TIMEOUT_MS = 1_500;
const BRIDGE_READY_TIMEOUT_MS = 15_000;
const BRIDGE_READY_INTERVAL_MS = 500;

export const isChromeBrowserMcp = (mcpId: string): boolean =>
  mcpId === CHROME_BROWSER_MCP_ID;

export const buildChromeBrowserMcpConfig = (
  sessionState: SessionState,
  owner: 'desktop' | 'extension',
): Record<string, unknown> => {
  const selfPort = parseInt(process.env.CRUX_BACKEND_PORT || String(PORT), 10);
  return {
    type: 'remote',
    url: `http://127.0.0.1:${selfPort}/api/chrome-mcp`,
    enabled: true,
    oauth: false,
    timeout: EXTENSION_MCP_TIMEOUT_MS,
    headers: {
      'x-crux-browser-owner': owner,
      'x-crux-browser-session-id': sessionState.sessionId,
      'x-internal-secret': INTERNAL_API_SECRET,
    },
  };
};

export const listChromeBrowserTools = async (sessionState: SessionState): Promise<string[]> => {
  if (!sessionState.client) return [];
  const seen = new Set<string>();
  const directory = sessionState.isSandboxMode
    ? sessionState.sandboxPath || undefined
    : sessionState.folderPath || undefined;
  const addIfChromeTool = (toolId: unknown): void => {
    if (typeof toolId !== 'string') return;
    if (
      toolId.startsWith('mcp_chrome-browser_')
      || toolId.startsWith('chrome-browser_')
      || toolId.startsWith('mcp_chrome_browser_')
      || toolId.startsWith('chrome_browser_')
    ) {
      seen.add(toolId);
    }
  };

  try {
    const result = await sessionState.client.tool.ids({
      query: directory ? { directory } : undefined,
    });
    const allTools: string[] = (result.data as string[]) || [];
    for (const toolId of allTools) addIfChromeTool(toolId);
  } catch {
    // tool.ids() is experimental; fall through to tool.list().
  }

  if (seen.size === 0 && sessionState.currentProvider && sessionState.currentModel) {
    try {
      const result = await (sessionState.client.tool.list as any)({
        query: {
          ...(directory ? { directory } : {}),
          provider: sessionState.currentProvider,
          model: sessionState.currentModel,
        },
      });
      const tools = result?.data || result || [];
      if (Array.isArray(tools)) {
        for (const tool of tools) {
          addIfChromeTool(tool?.id);
          addIfChromeTool(tool?.name);
          addIfChromeTool(tool?.tool);
        }
      }
    } catch {
      // Best-effort fallback only.
    }
  }

  return Array.from(seen);
};

const listChromeBrowserToolsBestEffort = async (sessionState: SessionState): Promise<string[]> => {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      listChromeBrowserTools(sessionState),
      new Promise<string[]>((resolve) => {
        timeout = setTimeout(() => resolve([]), CHROME_VISIBLE_TOOL_LOOKUP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
};

export const connectChromeBrowserMcpForSession = async (
  sessionState: SessionState,
  owner: 'desktop' | 'extension',
): Promise<string[]> => {
  if (!sessionState.client) return [];

  if (!(await isBridgeAlive())) {
    const ready = await waitForBridge(BRIDGE_READY_TIMEOUT_MS, BRIDGE_READY_INTERVAL_MS);
    if (!ready) {
      throw new Error('Install and open the Chrome extension before connecting Chrome.');
    }
  }

  await sessionState.client.mcp.add({
    body: {
      name: CHROME_BROWSER_MCP_ID,
      config: buildChromeBrowserMcpConfig(sessionState, owner) as any,
    },
  }).catch(() => {});

  await sessionState.client.mcp.connect({ path: { name: CHROME_BROWSER_MCP_ID } });

  const tools = await listChromeBrowserToolsBestEffort(sessionState);

  if (tools.length === 0) {
    log.warn(
      `Chrome MCP connected for ${owner} session ${sessionState.sessionId}, but OpenCode did not expose chrome-browser IDs in the quick visible-tool check. Continuing; prompt-time tool registry may still include them.`,
    );
  }

  sessionState.connectedMcpIds.add(CHROME_BROWSER_MCP_ID);
  sessionState.activeMcpIds.add(CHROME_BROWSER_MCP_ID);
  log.info(`Chrome MCP connected for ${owner} session ${sessionState.sessionId} (${tools.length} visible tool IDs)`);
  return tools;
};

export const buildChromeBrowserConnectedPrompt = (tools: string[]): string => {
  const toolList = tools.length > 0
    ? tools.map(toolId => `- ${toolId}`).join('\n')
    : '- Browser tools are connected. Use the exact tool IDs shown in your tool catalog.';

  return `[System] Chrome has been connected. You can now control the user's logged-in Chrome browser through the selected MCP.\n\n` +
    `Use these EXACT browser tool identifiers. Do not shorten or rename them:\n${toolList}\n\n` +
    `For browser-specific tasks, use find_skills first. If browser-skills is available, load it with use_skill("browser-skills") before advanced browser automation, Excalidraw work, page modification, or content-to-diagram tasks.\n\n` +
    `Chrome control is exclusive. If another surface is currently using Chrome, stop that request before trying again.`;
};
