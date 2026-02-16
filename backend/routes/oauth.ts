// routes/oauth.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  saveConnectorTokens,
  disconnectConnector,
  getAllConnectors,
  getConnectorTokens,
} from '../services/connectors.js';
import { generateCallbackHTML } from '../utils/oauthCallback.js';

// --- GitHub OAuth Config ---

const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID;
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET;
const OAUTH_CALLBACK_URL = process.env.OAUTH_CALLBACK_URL!;

// --- Notion OAuth Config ---

const NOTION_CLIENT_ID = process.env.NOTION_CLIENT_ID;
const NOTION_CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;

// --- Types ---

interface OAuthUrlQuery {
  service: string;
}

interface OAuthCallbackQuery {
  code?: string;
  state?: string;
  error?: string;
}

interface DisconnectParams {
  service: string;
}

// --- Routes ---

/**
 * GET /api/connectors
 * Returns all connectors and their connection status
 */
export const getConnectorsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const connectors = getAllConnectors();
  return { connectors };
};

/**
 * GET /api/oauth/:service/url
 * Returns the OAuth authorization URL for a service
 */
export const getOAuthUrlRoute = async (
  req: FastifyRequest<{ Params: OAuthUrlQuery }>,
  reply: FastifyReply
) => {
  const { service } = req.params;

  if (service === 'github') {
    if (!GITHUB_CLIENT_ID) {
      return reply.code(500).send({ error: 'GitHub OAuth not configured' });
    }

    const state = Buffer.from(JSON.stringify({ 
      service: 'github',
      timestamp: Date.now() 
    })).toString('base64');

    const scopes = ['repo', 'read:org', 'read:user'].join(' ');

    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', GITHUB_CLIENT_ID);
    url.searchParams.set('redirect_uri', OAUTH_CALLBACK_URL);
    url.searchParams.set('scope', scopes);
    url.searchParams.set('state', state);

    console.log('[OAuth] Generated GitHub auth URL');
    return { url: url.toString(), service: 'github' };
  }

  if (service === 'notion') {
    if (!NOTION_CLIENT_ID) {
      return reply.code(500).send({ error: 'Notion OAuth not configured' });
    }

    const state = Buffer.from(JSON.stringify({
      service: 'notion',
      timestamp: Date.now()
    })).toString('base64');

    const url = new URL('https://api.notion.com/v1/oauth/authorize');
    url.searchParams.set('client_id', NOTION_CLIENT_ID);
    url.searchParams.set('redirect_uri', OAUTH_CALLBACK_URL);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('owner', 'user');
    url.searchParams.set('state', state);

    console.log('[OAuth] Generated Notion auth URL');
    return { url: url.toString(), service: 'notion' };
  }

  // Future: Add Google OAuth for Gmail/Calendar here

  return reply.code(400).send({ error: `Unknown service: ${service}` });
};

/**
 * GET /api/oauth/callback
 * Handles OAuth callback from provider
 */
export const oauthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: OAuthCallbackQuery }>,
  reply: FastifyReply
) => {
  const { code, state, error } = req.query;

  if (error) {
    console.error('[OAuth] Callback error:', error);
    return reply.type('text/html').send(generateCallbackHTML(false, 'Authorization denied'));
  }

  if (!code || !state) {
    return reply.type('text/html').send(generateCallbackHTML(false, 'Missing code or state'));
  }

  // Decode state to get service
  let stateData: { service: string; timestamp: number };
  try {
    stateData = JSON.parse(Buffer.from(state, 'base64').toString('utf-8'));
  } catch {
    return reply.type('text/html').send(generateCallbackHTML(false, 'Invalid state'));
  }

  const { service } = stateData;

  // --- GitHub Token Exchange ---
  if (service === 'github') {
    if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET) {
      return reply.type('text/html').send(generateCallbackHTML(false, 'GitHub OAuth not configured', undefined, 'github'));
    }

    try {
      // Exchange code for token
      const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          client_id: GITHUB_CLIENT_ID,
          client_secret: GITHUB_CLIENT_SECRET,
          code,
          redirect_uri: OAUTH_CALLBACK_URL,
        }),
      });

      const tokenData = await tokenResponse.json() as {
        access_token?: string;
        token_type?: string;
        scope?: string;
        error?: string;
        error_description?: string;
      };

      if (tokenData.error || !tokenData.access_token) {
        console.error('[OAuth] GitHub token error:', tokenData.error_description || tokenData.error);
        return reply.type('text/html').send(generateCallbackHTML(false, tokenData.error_description || 'Token exchange failed', undefined, 'github'));
      }

      // Get user info
      const userResponse = await fetch('https://api.github.com/user', {
        headers: {
          'Authorization': `Bearer ${tokenData.access_token}`,
          'Accept': 'application/vnd.github.v3+json',
        },
      });

      const userData = await userResponse.json() as {
        login?: string;
        email?: string;
      };

      // Save tokens
      saveConnectorTokens('github', {
        accessToken: tokenData.access_token,
        tokenType: tokenData.token_type,
        scope: tokenData.scope,
      }, userData.email || userData.login);

      console.log('[OAuth] GitHub connected for:', userData.login);
      return reply.type('text/html').send(generateCallbackHTML(true, 'GitHub connected!', userData.login, 'github'));

    } catch (err) {
      console.error('[OAuth] GitHub exchange error:', err);
      return reply.type('text/html').send(generateCallbackHTML(false, 'Failed to connect GitHub', undefined, 'github'));
    }
  }

  // --- Notion Token Exchange ---
  if (service === 'notion') {
    if (!NOTION_CLIENT_ID || !NOTION_CLIENT_SECRET) {
      return reply.type('text/html').send(generateCallbackHTML(false, 'Notion OAuth not configured', undefined, 'notion'));
    }

    try {
      // Notion uses Basic auth for token exchange
      const credentials = Buffer.from(`${NOTION_CLIENT_ID}:${NOTION_CLIENT_SECRET}`).toString('base64');

      const tokenResponse = await fetch('https://api.notion.com/v1/oauth/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Basic ${credentials}`,
        },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          code,
          redirect_uri: OAUTH_CALLBACK_URL,
        }),
      });

      const tokenData = await tokenResponse.json() as {
        access_token?: string;
        token_type?: string;
        bot_id?: string;
        workspace_name?: string;
        workspace_id?: string;
        owner?: { user?: { name?: string; person?: { email?: string } } };
        error?: string;
      };

      if (tokenData.error || !tokenData.access_token) {
        console.error('[OAuth] Notion token error:', tokenData.error);
        return reply.type('text/html').send(generateCallbackHTML(false, tokenData.error || 'Token exchange failed', undefined, 'notion'));
      }

      const ownerEmail = tokenData.owner?.user?.person?.email;
      const workspaceName = tokenData.workspace_name;

      // Save tokens
      saveConnectorTokens('notion', {
        accessToken: tokenData.access_token,
        tokenType: tokenData.token_type,
      }, ownerEmail || workspaceName);

      console.log('[OAuth] Notion connected for workspace:', workspaceName);
      return reply.type('text/html').send(generateCallbackHTML(true, 'Notion connected!', workspaceName, 'notion'));

    } catch (err) {
      console.error('[OAuth] Notion exchange error:', err);
      return reply.type('text/html').send(generateCallbackHTML(false, 'Failed to connect Notion', undefined, 'notion'));
    }
  }

  return reply.type('text/html').send(generateCallbackHTML(false, `Unknown service: ${service}`, undefined, service));
};

/**
 * POST /api/oauth/:service/disconnect
 * Disconnects a service
 */
export const disconnectRoute = async (
  req: FastifyRequest<{ Params: DisconnectParams }>,
  reply: FastifyReply
) => {
  const { service } = req.params;

  const success = disconnectConnector(service);

  if (success) {
    return { success: true, message: `${service} disconnected` };
  }

  return reply.code(404).send({ error: `Connector not found: ${service}` });
};

/**
 * GET /api/oauth/:service/status
 * Check connection status of a service
 */
export const getStatusRoute = async (
  req: FastifyRequest<{ Params: { service: string } }>,
  reply: FastifyReply
) => {
  const { service } = req.params;
  const tokens = getConnectorTokens(service);

  return {
    service,
    connected: !!tokens,
  };
};