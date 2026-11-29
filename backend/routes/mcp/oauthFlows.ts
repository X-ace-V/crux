// routes/mcp/oauthFlows.ts
// OAuth infrastructure (DCR + PKCE) and OAuth route handlers for MCP connectors.

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import { markConnectorConnected, saveConnectorAuthData } from '../../services/mcp/connectors.js';
import { getMCPAuthConfig, exchangeCodeForToken, saveGoogleCredentials, verifyCustomOAuthState, setConnectorAuthError } from '../../services/mcp/mcpAuth.js';
import { runPreflightAfterConnect } from './googleByok.js';
import { authResultPage } from '../../utils/authPages.js';
import { getLocalBackendUrl } from '../../utils/localBackendUrl.js';
import {
  log,
  OAUTH_FLOW_TTL_MS,
  OAUTH_CLEANUP_INTERVAL_MS,
  METADATA_FETCH_TIMEOUT_MS,
  DCR_REQUEST_TIMEOUT_MS,
  TOKEN_EXCHANGE_TIMEOUT_MS,
  DEFAULT_TOKEN_EXPIRY_MS,
} from './shared.js';

// ── OpenCode OAuth helpers (DCR + PKCE) ──
// The OpenCode SDK's auth.start() is CLI-only — we implement the MCP OAuth spec
// ourselves: DCR for client registration, PKCE authorization code flow for consent.

export interface PendingOAuthFlow {
  mcpId: string;
  userId: string;
  codeVerifier: string;
  clientId: string;
  clientSecret?: string;
  tokenEndpoint: string;
  redirectUri: string;
  createdAt: number;
}

export const pendingOAuthFlows = new Map<string, PendingOAuthFlow>();
const oauthMetadataCache = new Map<string, any>();

// Prevents memory leaks from abandoned OAuth flows
setInterval(() => {
  const now = Date.now();
  for (const [key, flow] of pendingOAuthFlows) {
    if (now - flow.createdAt > OAUTH_FLOW_TTL_MS) {
      pendingOAuthFlows.delete(key);
    }
  }
}, OAUTH_CLEANUP_INTERVAL_MS);

export async function fetchOAuthMetadata(mcpServerUrl: string): Promise<any> {
  const baseUrl = new URL(mcpServerUrl).origin;
  const cached = oauthMetadataCache.get(baseUrl);
  if (cached) return cached;

  const metadataUrl = `${baseUrl}/.well-known/oauth-authorization-server`;
  const response = await axios.get(metadataUrl, { timeout: METADATA_FETCH_TIMEOUT_MS });
  oauthMetadataCache.set(baseUrl, response.data);
  return response.data;
}

export async function performDCR(
  registrationEndpoint: string,
  redirectUri: string,
  mcpName: string,
): Promise<{ clientId: string; clientSecret?: string }> {
  const response = await axios.post(registrationEndpoint, {
    client_name: `Crux - ${mcpName}`,
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, { timeout: DCR_REQUEST_TIMEOUT_MS });

  return {
    clientId: response.data.client_id,
    clientSecret: response.data.client_secret,
  };
}

// Both callbacks terminate on this local backend's loopback address (paths
// registered in routes/local.ts and exempted in auth/localRequestGuard.ts).
export function getOAuthCallbackUrl(_mcpId?: string): string {
  return `${getLocalBackendUrl()}/api/mcp/opencode-oauth/local-callback`;
}

export const getCustomOAuthCallbackUrl = (): string =>
  `${getLocalBackendUrl()}/api/mcp/google/oauth/callback`;

// One-time: the flow is removed whether or not it matches. The state is
// unsigned base64, so only the stored flow says which connector this is.
const takePendingOAuthFlow = (stateParam: string): PendingOAuthFlow | null => {
  let decoded: { mcp?: unknown; nonce?: unknown };
  try {
    decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
  } catch {
    return null;
  }
  if (typeof decoded?.nonce !== 'string') return null;
  const pending = pendingOAuthFlows.get(decoded.nonce);
  if (!pending) return null;
  pendingOAuthFlows.delete(decoded.nonce);
  if (Date.now() - pending.createdAt > OAUTH_FLOW_TTL_MS || decoded.mcp !== pending.mcpId) return null;
  return pending;
};

// ── Route Handlers ──

// GET /api/mcp/oauth/callback
export const mcpOAuthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>,
  reply: FastifyReply,
) => {
  const { code, state: stateParam, error } = req.query;

  // Verify the HMAC-signed state (mints a forged victim userId otherwise —
  // OAuth account fixation). Reject tampered/expired/forged states.
  const verifiedState = typeof stateParam === 'string' ? verifyCustomOAuthState(stateParam) : null;

  if (error) {
    log.error('OAuth auth error:', error);
    // Only a state we issued may flag a connector, so a stray link can't.
    if (verifiedState) setConnectorAuthError(verifiedState.mcp, String(error));
    return reply.code(400).type('text/html').send(authResultPage('error', error));
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }

  if (!verifiedState) {
    return reply.code(400).send({ error: 'Invalid state parameter' });
  }
  const mcpId = verifiedState.mcp;
  const stateUserId = verifiedState.userId;

  // Prefer userId from the OAuth state (set by the flow initiator) over the browser
  // cookie — the callback may arrive in a different browser (e.g. system browser vs Electron)
  const userId = stateUserId || (req as any).authUser?.id;
  if (!userId) {
    return reply.code(401).send({ error: 'Authentication required - please sign in and try again' });
  }

  const config = getMCPAuthConfig(mcpId);
  if (!config) {
    return reply.code(404).send({ error: `Unknown MCP: ${mcpId}` });
  }

  // Rebuild the exact redirect_uri the provider saw on the auth request — token
  // exchange fails with invalid_grant if these don't match byte-for-byte. The
  // port comes from CRUX_BACKEND_PORT, not a request header, so it's not spoofable.
  const callbackUrl = getCustomOAuthCallbackUrl();

  try {
    const tokens = await exchangeCodeForToken(mcpId, code, callbackUrl, userId, verifiedState.codeVerifier);
    if (!tokens) {
      throw new Error('Token exchange returned null');
    }
    if (tokens.errorCode) {
      // Google returns invalid_client / invalid_grant here when the BYOK keys
      // don't match the authorization code's audience — bubble it up so the
      // user sees something better than "Could not exchange...".
      const friendly = tokens.errorCode === 'invalid_client'
        ? 'Your Google Client ID or Client Secret looks wrong. Open Settings → Connections → Google → Setup Guide and re-paste the keys from your Google Cloud project.'
        : tokens.errorDescription || 'Google rejected the OAuth request.';
      throw new Error(friendly);
    }
    if (!tokens.accessToken) {
      throw new Error('Token exchange did not return an access token');
    }

    // custom_oauth is Google Workspace only (a local server reading these tokens from disk).
    await saveGoogleCredentials(userId, {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken || '',
      scope: tokens.scope || '',
      token_type: tokens.tokenType || 'Bearer',
      expiry_date: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : Date.now() + DEFAULT_TOKEN_EXPIRY_MS,
    } as any);

    await markConnectorConnected(userId, mcpId);
    log.info(`OAuth: ${mcpId} connected successfully`);

    // Google Workspace specifically — discover which APIs / scopes the user
    // actually gave us so the agent only sees usable tools. Fire-and-forget;
    // failures here downgrade gracefully (tool list falls open).
    if (mcpId === 'gmail') {
      void runPreflightAfterConnect(userId);
    }

    return reply.type('text/html').send(authResultPage('success'));
  } catch (err) {
    const detail = (err as Error)?.message || 'Unknown error';
    log.error(`OAuth: Token exchange failed for ${mcpId}:`, detail);
    setConnectorAuthError(mcpId, detail);
    return reply.code(400).type('text/html').send(authResultPage('error', detail));
  }
};

// GET /api/mcp/opencode-oauth/callback — exchanges auth code for tokens via DCR + PKCE
export const opencodeOAuthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>,
  reply: FastifyReply,
) => {
  const { code, state: stateParam, error } = req.query;
  const pending = typeof stateParam === 'string' ? takePendingOAuthFlow(stateParam) : null;

  if (error) {
    log.error('OpenCode OAuth auth error:', error);
    if (pending) setConnectorAuthError(pending.mcpId, String(error));
    return reply.code(400).type('text/html').send(authResultPage('error', error));
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }
  if (!pending) {
    return reply.code(400).send({ error: 'Invalid or expired OAuth state. Please try connecting again.' });
  }
  const mcpId = pending.mcpId;

  // Use the userId from the flow initiator, not the browser cookie —
  // the callback may arrive in a different browser (e.g. system browser vs Electron)
  const userId = pending.userId;

  const config = getMCPAuthConfig(mcpId);

  try {
    // Confidential clients (DCR returned a secret) authenticate via HTTP Basic
    // per RFC 6749 §2.3.1 — Notion silently fails body-form auth and returns
    // invalid_grant. Public clients send client_id in the body instead.
    const isConfidential = !!pending.clientSecret;
    const tokenBody: Record<string, string> = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.codeVerifier,
    };
    if (!isConfidential) {
      tokenBody.client_id = pending.clientId;
    }
    const tokenHeaders: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (isConfidential) {
      const basic = Buffer.from(`${pending.clientId}:${pending.clientSecret}`).toString('base64');
      tokenHeaders.Authorization = `Basic ${basic}`;
    }

    const tokenResponse = await axios.post(
      pending.tokenEndpoint,
      new URLSearchParams(tokenBody).toString(),
      {
        headers: tokenHeaders,
        timeout: TOKEN_EXCHANGE_TIMEOUT_MS,
        maxRedirects: 0, // a 307/308 would resend code + client secret to another origin
      },
    );

    const { access_token, refresh_token, expires_in, token_type } = tokenResponse.data;

    const credentialsPayload = {
      credentials: {
        accessToken: access_token,
        refreshToken: refresh_token || '',
        tokenType: token_type || 'Bearer',
        expiresAt: expires_in ? Date.now() + expires_in * 1000 : undefined,
        dcrClientId: pending.clientId,
        dcrClientSecret: pending.clientSecret,
        tokenEndpoint: pending.tokenEndpoint,
      },
    };
    await saveConnectorAuthData(userId, mcpId, credentialsPayload);

    await markConnectorConnected(userId, mcpId);
    log.info(`OpenCode OAuth: ${mcpId} authorized successfully`);  // userId dropped - opaque UUID still PII at info

    return reply.type('text/html').send(authResultPage('success'));
  } catch (err) {
    const ax = err as any;
    const detail = ax?.response?.data ?? ax?.message ?? String(err);
    log.error(
      `OpenCode OAuth token exchange failed for ${mcpId}:`,
      typeof detail === 'string' ? detail : JSON.stringify(detail),
    );
    setConnectorAuthError(mcpId, 'Could not exchange authorization code for tokens.');
    return reply.code(400).type('text/html').send(authResultPage('error', 'Could not exchange authorization code for tokens.'));
  }
};
