// custom-plugin/connector-tools.ts
// Connector self-service tools for the OpenCode agent — the MCP analogue of
// find_skills / use_skill.
//
//   find_connectors  → list the connectors the user has ALREADY authenticated
//                      (id + one-line hint). Cheap: no tool schemas loaded.
//   use_connector(id)→ activate one for THIS chat and return its tool IDs.
//
// Both call back to the parent backend over loopback (the child gets
// CRUX_BACKEND_PORT + CRUX_SESSION_ID in its env at spawn). The parent owns the
// live OpenCode client, so it does the actual mcp.add/connect via the shared
// services/mcp/sessionMcp helpers — this tool never touches the SDK directly.
//
// Authentication is enforced parent-side: use_connector can only activate a
// connector the user has connected in Settings. It never triggers a login.

import { z } from 'zod';
import type { ToolContext } from '@opencode-ai/plugin/tool';
import { extractErrorMessage } from './shared.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CONNECTOR_TOOLS');

const backendBaseUrl = (): string => {
  const port = process.env.CRUX_BACKEND_PORT || process.env.PORT || '3000';
  return `http://localhost:${port}`;
};

const internalHeaders = (): Record<string, string> => ({
  'x-crux-session-id': process.env.CRUX_SESSION_ID || '',
  'x-internal-secret': process.env.INTERNAL_API_SECRET || '',
});

const INTERNAL_CALL_TIMEOUT_MS = 60_000;

const callBackend = async (
  path: string,
  init: { method: 'GET' | 'POST' },
): Promise<{ ok: boolean; status: number; body: any }> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INTERNAL_CALL_TIMEOUT_MS);
  try {
    // POST carries no fields, but Fastify rejects an application/json POST with
    // an empty body — so send "{}" and only set Content-Type when there's a body.
    const isPost = init.method === 'POST';
    const res = await fetch(`${backendBaseUrl()}${path}`, {
      method: init.method,
      headers: isPost
        ? { ...internalHeaders(), 'Content-Type': 'application/json' }
        : internalHeaders(),
      ...(isPost ? { body: '{}' } : {}),
      signal: controller.signal,
    });
    let body: any = null;
    try { body = await res.json(); } catch { /* non-JSON / empty */ }
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
};

export const connectorTools = {
  find_connectors: {
    description: `List the connectors (MCP integrations) the user has already connected and authenticated, with a short hint of what each is for.
Use this BEFORE telling the user a capability is unavailable — if a matching connector is listed, activate it with use_connector instead of asking the user to connect it.
Does NOT load any tools into context; it only lists what is available.`,
    args: {},
    async execute() {
      try {
        const { ok, status, body } = await callBackend('/api/internal/connectors', { method: 'GET' });
        if (!ok) {
          if (status === 409) {
            return 'Connector discovery is unavailable for this session right now.';
          }
          return `Failed to list connectors (status ${status}).`;
        }
        const connectors: Array<{ id: string; name: string; hint: string; active: boolean }> =
          body?.connectors || [];
        if (connectors.length === 0) {
          return 'No connectors are currently connected. The user can connect integrations (GitHub, Notion, Google Workspace, Chrome, etc.) in Settings → Connectors.';
        }
        const list = connectors
          .map((c, i) => `${i + 1}. ${c.id}${c.active ? ' (already active)' : ''}\n   ${c.name} — ${c.hint}`)
          .join('\n\n');
        return `Connected connectors (${connectors.length}):\n\n${list}\n\nUse use_connector with a connector id to activate it for this chat.`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('find_connectors error:', message);
        return `Failed to list connectors: ${message}`;
      }
    },
  },

  use_connector: {
    description: `Activate a connector (by id, from find_connectors) for the current chat so its tools become available.
Only works for connectors the user has already authenticated — it never logs the user in. If the connector isn't connected, you'll be told to ask the user to connect it in Settings.
After activation, the connector's tools (e.g. mcp_<id>_*) can be called directly.`,
    args: {
      connector_id: z.string().describe('The exact connector id to activate (from find_connectors, e.g. "github", "notion")'),
    },
    async execute(args: { connector_id: string }, _ctx: ToolContext) {
      const connectorId = (args.connector_id || '').trim();
      if (!connectorId) {
        return 'Error: connector_id is required. Use find_connectors to see available connectors.';
      }
      // Guard against path tricks before it hits the route param.
      if (!/^[A-Za-z0-9_-]+$/.test(connectorId)) {
        return `Invalid connector id: "${connectorId}".`;
      }

      try {
        const { ok, status, body } = await callBackend(
          `/api/internal/connectors/${encodeURIComponent(connectorId)}/activate`,
          { method: 'POST' },
        );

        if (!ok) {
          const msg = body?.message || `status ${status}`;
          if (status === 403 && body?.error === 'not_authenticated') {
            return msg; // already a clear "ask the user to connect in Settings" message
          }
          if (status === 404) {
            return `Unknown connector "${connectorId}". Use find_connectors to see valid ids.`;
          }
          // Stale/disconnected connector — its authorization no longer works.
          // Relay the "reconnect in Settings" message; do NOT keep trying tools.
          if (status === 409 && body?.error === 'auth_expired') {
            return msg;
          }
          if (status === 409) {
            return 'No active chat session to attach the connector to right now.';
          }
          return `Failed to activate "${connectorId}": ${msg}`;
        }

        const name = body?.name || connectorId;
        const tools: string[] = body?.tools || [];
        if (body?.alreadyActive) {
          return `"${name}" is already active for this chat. Its tools are available.`;
        }
        const toolLines = tools.length > 0
          ? `\n\nAvailable tools:\n${tools.map((t) => `- ${t}`).join('\n')}`
          : '';
        return `Connected "${name}" for this chat. You can now use its tools.${toolLines}`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('use_connector error:', message);
        return `Failed to activate "${connectorId}": ${message}`;
      }
    },
  },

  stop_connector: {
    description: `Deactivate a connector you previously activated with use_connector, removing its tools from this chat.
Call this once you're done using a connector and won't need it again this turn — it frees the context its tools occupy so the conversation stays lean. It is session-scoped: it does NOT log the user out or disconnect them in Settings; the connector can be re-activated later for free.
Do NOT deactivate a connector the user manually selected for this chat (those should stay available).`,
    args: {
      connector_id: z.string().describe('The exact connector id to deactivate (e.g. "github", "notion")'),
    },
    async execute(args: { connector_id: string }, _ctx: ToolContext) {
      const connectorId = (args.connector_id || '').trim();
      if (!connectorId) {
        return 'Error: connector_id is required.';
      }
      if (!/^[A-Za-z0-9_-]+$/.test(connectorId)) {
        return `Invalid connector id: "${connectorId}".`;
      }

      try {
        const { ok, status, body } = await callBackend(
          `/api/internal/connectors/${encodeURIComponent(connectorId)}/deactivate`,
          { method: 'POST' },
        );

        if (!ok) {
          const msg = body?.message || `status ${status}`;
          if (status === 404) {
            return `Unknown connector "${connectorId}".`;
          }
          if (status === 409) {
            return 'No active chat session to detach the connector from right now.';
          }
          return `Failed to deactivate "${connectorId}": ${msg}`;
        }

        const name = body?.name || connectorId;
        if (body?.alreadyInactive) {
          return `"${name}" was not active in this chat — nothing to free.`;
        }
        return `Deactivated "${name}" for this chat. Its tools are no longer loaded. Re-activate with use_connector if you need it again.`;
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('stop_connector error:', message);
        return `Failed to deactivate "${connectorId}": ${message}`;
      }
    },
  },
};
