// routes/mcp/customConnectors.ts
// Custom MCP CRUD routes (add, list, update, delete user-defined connectors).

import type { FastifyRequest, FastifyReply } from 'fastify';
import { markConnectorConnected, disconnectConnector, isConnectorConnected } from '../../services/mcp/connectors.js';
import { MCP_AUTH_CONFIGS, isCustomMCP, addCustomMCP, getCustomMCPs, updateCustomMCP, removeCustomMCP } from '../../services/mcp/mcpAuth.js';
import type { MCPAuthType } from '../../services/mcp/mcpAuth.js';
import { fetchOAuthMetadata } from './oauthFlows.js';
import { log, getActiveClient } from './shared.js';
import type { MCPParams } from '../../types/routes.js';

interface AddCustomMCPBody {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

interface UpdateCustomMCPBody {
  name?: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

// Env and header values never leave the backend: only their names, and whether a value is set.
const namesOnly = (values?: Record<string, string>) =>
  Object.entries(values || {}).map(([name, value]) => ({ name, set: !!value }));

const sanitizeCustomMCP = (mcp: any) => {
  const { command, env, headers, lockedSecrets, ...rest } = mcp;
  // Saved env/headers exist but can't be decrypted with this ENCRYPTION_KEY.
  return { ...rest, env: namesOnly(env), headers: namesOnly(headers), secretsLocked: !!lockedSecrets };
};

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Hop-by-hop / framing headers the proxy and HTTP client own.
const RESERVED_HEADER = /^(host|content-length|transfer-encoding|connection|keep-alive|upgrade|te|trailer|proxy-.*)$/i;
// Visible Latin-1 plus space/tab: what an HTTP header value can carry.
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
const MAX_HEADERS_BYTES = 8192;

export const isValidHeader = (name: string, value: unknown): value is string =>
  HEADER_NAME.test(name) && !RESERVED_HEADER.test(name) && typeof value === 'string' && HEADER_VALUE.test(value);

// undefined = absent, null = invalid.
const parseHeaders = (headers: unknown): Record<string, string> | undefined | null => {
  if (headers === undefined) return undefined;
  if (typeof headers !== 'object' || headers === null || Array.isArray(headers)) return null;
  const out: Record<string, string> = {};
  let size = 0;
  for (const [name, value] of Object.entries(headers)) {
    if (!isValidHeader(name, value)) return null;
    size += name.length + value.length;
    out[name] = value;
  }
  return size > MAX_HEADERS_BYTES ? null : out;
};

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_ENV_VALUE = 8192;

// undefined = absent, null = invalid.
const parseEnv = (env: unknown): Record<string, string> | undefined | null => {
  if (env === undefined) return undefined;
  if (typeof env !== 'object' || env === null || Array.isArray(env)) return null;
  for (const [name, value] of Object.entries(env)) {
    if (!ENV_NAME.test(name) || typeof value !== 'string' || value.includes('\0') || value.length > MAX_ENV_VALUE) return null;
  }
  return env as Record<string, string>;
};

const isHttpUrl = (url: string): boolean => {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
};

// A remote server without headers gets OAuth (DCR + PKCE, like Notion/Canva)
// when it advertises the metadata; otherwise it needs no auth.
const detectAuthType = async (url: string | undefined, headers: Record<string, string> | undefined): Promise<MCPAuthType> => {
  if (!url || (headers && Object.keys(headers).length)) return 'none';
  try {
    const m = await fetchOAuthMetadata(url);
    return m?.authorization_endpoint && m?.token_endpoint && m?.registration_endpoint ? 'opencode_oauth' : 'none';
  } catch {
    return 'none';
  }
};

export const addCustomMCPRoute = async (
  req: FastifyRequest<{ Body: AddCustomMCPBody }>,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { name, url, command, args } = req.body || {};
  const headers = parseHeaders(req.body?.headers);
  const env = parseEnv(req.body?.env);

  if (typeof name !== 'string' || !name) {
    return reply.code(400).send({ error: 'name is required' });
  }
  if (!url && !command) {
    return reply.code(400).send({ error: 'Either url or command is required' });
  }
  if (url && !isHttpUrl(url)) {
    return reply.code(400).send({ error: 'URL must start with http:// or https://' });
  }
  if (headers === null) {
    return reply.code(400).send({ error: 'Headers must be text name/value pairs (Latin-1, 8 KB in total; no Host, Content-Length, Connection, Upgrade or Proxy-* headers)' });
  }
  if (env === null) {
    return reply.code(400).send({ error: 'Environment variables must be NAME=value text pairs (letters, digits, _; values up to 8 KB)' });
  }

  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id) {
    return reply.code(400).send({ error: 'Name must contain at least one letter or digit' });
  }
  if (MCP_AUTH_CONFIGS[id]) {
    return reply.code(409).send({ error: `An MCP with id "${id}" already exists` });
  }

  try {
    const authType = command ? 'none' : await detectAuthType(url, headers);
    const config = addCustomMCP(username, { name, url, command, args, env, headers, authType });
    // An OAuth server is connected by its callback, once the user signs in.
    if (authType === 'none') await markConnectorConnected(userId, id);

    return { success: true, mcp: sanitizeCustomMCP(config), authRequired: authType !== 'none' };
  } catch (err) {
    log.error('Add custom MCP error:', err);
    return reply.code(500).send({ error: 'Failed to add custom MCP' });
  }
};

export const getCustomMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const mcps = getCustomMCPs(username).map(sanitizeCustomMCP);
  return { mcps };
};

export const updateCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams; Body: UpdateCustomMCPBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { name, url, command, args } = req.body || {};
  const headers = parseHeaders(req.body?.headers);
  const env = parseEnv(req.body?.env);

  const existing = getCustomMCPs(username).find((m) => m.id === id);
  if (!existing) {
    return reply.code(404).send({ error: `Custom MCP not found: ${id}` });
  }
  if (url && !isHttpUrl(url)) {
    return reply.code(400).send({ error: 'URL must start with http:// or https://' });
  }
  if (headers === null) {
    return reply.code(400).send({ error: 'Headers must be text name/value pairs (Latin-1, 8 KB in total; no Host, Content-Length, Connection, Upgrade or Proxy-* headers)' });
  }
  if (env === null) {
    return reply.code(400).send({ error: 'Environment variables must be NAME=value text pairs (letters, digits, _; values up to 8 KB)' });
  }

  const urlChanged = url !== undefined && url !== existing.url;
  let authType = existing.authType;
  if (existing.type === 'remote' && !command && (urlChanged || headers !== undefined)) {
    authType = await detectAuthType(url ?? existing.url, headers ?? existing.headers);
  }

  const updated = updateCustomMCP(username, id, { name, url, command, args, env, headers, authType });
  if (!updated) {
    return reply.code(500).send({ error: 'Failed to update custom MCP' });
  }

  // Tokens belong to the server they came from: a new URL or auth mode signs in again.
  if (urlChanged || authType !== existing.authType) {
    await disconnectConnector(userId, id);
    if (authType === 'none') await markConnectorConnected(userId, id);
  }

  return { success: true, mcp: sanitizeCustomMCP(updated), authRequired: authType !== 'none' && !(await isConnectorConnected(userId, id)) };
};

export const deleteCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  if (!isCustomMCP(username, id)) {
    return reply.code(400).send({ error: `Cannot delete: "${id}" is not a custom MCP` });
  }

  const client = getActiveClient();
  if (client) {
    try {
      await client.mcp.disconnect({ path: { name: id } });
    } catch { /* may not be connected */ }
  }

  removeCustomMCP(username, id);
  await disconnectConnector(userId, id);

  log.info(`Deleted custom MCP: ${id}`);
  return { success: true };
};
