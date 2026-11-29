// routes/mcp/oauthFlows.ts
// OAuth infrastructure (DCR + PKCE) and OAuth route handlers for MCP connectors.

import type { FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import axios from 'axios';
import { markConnectorConnected, saveConnectorAuthData } from '../../services/mcp/connectors.js';
import { enqueueOAuthDelivery } from '../../services/mcp/oauthQueue.js';
import { getMCPAuthConfig, generateCustomOAuthUrl, exchangeCodeForToken, saveGoogleCredentials, verifyCustomOAuthState } from '../../services/mcp/mcpAuth.js';
import { runPreflightAfterConnect } from './googleByok.js';
import { authResultPage } from '../../utils/authPages.js';
import { getPublicBackendUrl } from '../../utils/publicBackendUrl.js';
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
import type { MCPParams } from '../../types/routes.js';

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

export function generatePKCE(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function getOAuthCallbackUrl(mcpId?: string): string {
  // localOnly opencode_oauth providers (Canva) only allowlist *loopback*
  // redirect URIs — our public hosted callback (api.crux.org.in) is rejected
  // with "Invalid redirect URI. It must be from an allowed host." So their
  // callback terminates on the LOCAL backend's loopback address instead. The
  // DCR + PKCE state for these is created in this same local process (the
  // /connect route), so the loopback callback can resolve it.
  //
  // Distinct path (`local-callback`) so it doesn't collide with the hosted
  // `/opencode-oauth/callback` when BOTH route groups register in the unified
  // dev process (CRUX_RUNTIME unset) — same reason the Google BYOK callback
  // uses its own path. See routes/local.ts.
  if (mcpId && getMCPAuthConfig(mcpId)?.localOnly) {
    return `${getLocalBackendUrl()}/api/mcp/opencode-oauth/local-callback`;
  }
  return `${getPublicBackendUrl()}/api/mcp/opencode-oauth/callback`;
}

// ── Route Handlers ──

// GET /api/mcp/:id/oauth/start — handles both custom_oauth and opencode_oauth.
// Called via authenticated AJAX from the renderer (cookies attach), returns
// { authUrl } as JSON. The renderer opens that URL in the system browser.
//
// Why JSON-not-redirect: opencode_oauth needs DCR + PKCE state stored in
// pendingOAuthFlows (in-process Map). When the system browser later hits
// /api/mcp/opencode-oauth/callback, the lookup must succeed against the
// SAME process that stored the state. Driving this whole flow through the
// hosted backend (renderer AJAX → hosted DCR → hosted callback) keeps
// state in one process. Previously the local Electron-bundled backend's
// connect handler did DCR locally and the callback ran on hosted, so the
// nonce was never findable in production.
export const mcpOAuthStartRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply,
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const config = getMCPAuthConfig(id);

  if (!config || (config.authType !== 'custom_oauth' && config.authType !== 'opencode_oauth')) {
    return reply.code(404).send({ error: `MCP ${id} does not use OAuth` });
  }

  if (config.authType === 'custom_oauth') {
    const callbackUrl = `${getPublicBackendUrl()}/api/mcp/oauth/callback`;
    const url = await generateCustomOAuthUrl(id, callbackUrl, userId);
    if (!url) {
      return reply.code(500).send({ error: 'Failed to generate OAuth URL' });
    }
    return { authUrl: url };
  }

  // opencode_oauth: discover endpoints via DCR, then PKCE authorize
  try {
    const metadata = await fetchOAuthMetadata(config.url!);
    const redirectUri = getOAuthCallbackUrl(id);
    const dcr = await performDCR(metadata.registration_endpoint, redirectUri, config.name);
    const { codeVerifier, codeChallenge } = generatePKCE();
    const stateNonce = crypto.randomBytes(16).toString('hex');
    const statePayload = Buffer.from(JSON.stringify({ mcp: id, nonce: stateNonce })).toString('base64');

    pendingOAuthFlows.set(stateNonce, {
      mcpId: id,
      userId,
      codeVerifier,
      clientId: dcr.clientId,
      clientSecret: dcr.clientSecret,
      tokenEndpoint: metadata.token_endpoint,
      redirectUri,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: dcr.clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: statePayload,
      // Force the account chooser so a reconnect can pick a different account
      // instead of silently reusing the provider's logged-in session.
      prompt: 'select_account',
    });
    const authUrl = `${metadata.authorization_endpoint}?${params.toString()}`;

    log.debug(`${id} opencode_oauth: returning authorization URL`);
    return { authUrl };
  } catch (err: any) {
    log.error(`${id} OAuth start failed:`, err?.message);
    return reply.code(500).send({
      error: `Failed to initiate OAuth for ${config.name}: ${err?.message || 'Unknown error'}`,
    });
  }
};

// GET /api/mcp/oauth/callback
export const mcpOAuthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>,
  reply: FastifyReply,
) => {
  const { code, state: stateParam, error } = req.query;

  if (error) {
    log.error('OAuth auth error:', error);
    return reply.code(400).type('text/html').send(authResultPage('error', error));
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }

  // Verify the HMAC-signed state (mints a forged victim userId otherwise —
  // OAuth account fixation). Reject tampered/expired/forged states.
  const verifiedState = verifyCustomOAuthState(stateParam);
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
  // exchange fails with invalid_grant ("Bad Request") if these don't match
  // byte-for-byte. Derive it from a fixed, configured value (NOT the request
  // Host/x-forwarded-host header — a spoofed host must not be able to steer the
  // token exchange):
  //   • gmail uses the local BYOK loopback flow, whose auth URL was built with
  //     getLocalBackendUrl()/api/mcp/google/oauth/callback (routes/local.ts +
  //     googleByok.ts:localCallbackUrl). The port comes from CRUX_BACKEND_PORT,
  //     not a request header, so it's not spoofable.
  //   • every other custom_oauth connector authorizes against the hosted public
  //     callback.
  const callbackUrl = mcpId === 'gmail'
    ? `${getLocalBackendUrl()}/api/mcp/google/oauth/callback`
    : `${getPublicBackendUrl()}/api/mcp/oauth/callback`;

  try {
    const tokens = await exchangeCodeForToken(mcpId, code, callbackUrl, userId);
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

    const credentialsPayload = config.type === 'local'
      ? {
          access_token: tokens.accessToken,
          refresh_token: tokens.refreshToken || '',
          scope: tokens.scope || '',
          token_type: tokens.tokenType || 'Bearer',
          expiry_date: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : Date.now() + DEFAULT_TOKEN_EXPIRY_MS,
        }
      : {
          credentials: {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken || '',
            tokenType: tokens.tokenType || 'Bearer',
            expiresAt: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : undefined,
          },
        };

    if (config.type === 'local') {
      await saveGoogleCredentials(userId, credentialsPayload as any);
    } else {
      await saveConnectorAuthData(userId, mcpId, credentialsPayload as any);
    }

    await markConnectorConnected(userId, mcpId);
    log.info(`OAuth: ${mcpId} connected successfully`);

    // Google Workspace specifically — discover which APIs / scopes the user
    // actually gave us so the agent only sees usable tools. Fire-and-forget;
    // failures here downgrade gracefully (tool list falls open).
    if (mcpId === 'gmail') {
      void runPreflightAfterConnect(userId);
    }

    // Hand the freshly-issued token to the user's local backend so it can
    // store the encrypted copy in its own SQLite. C20 drops the hosted-side
    // saveConnectorAuthData write above; until then both sides hold the data
    // (hosted as the legacy fallback, local as the new authoritative store).
    enqueueOAuthDelivery(userId, { mcpId, payload: credentialsPayload });

    return reply.type('text/html').send(authResultPage('success'));
  } catch (err) {
    const detail = (err as Error)?.message || 'Unknown error';
    log.error(`OAuth: Token exchange failed for ${mcpId}:`, detail);
    return reply.code(400).type('text/html').send(authResultPage('error', detail));
  }
};

// GET /api/mcp/opencode-oauth/callback — exchanges auth code for tokens via DCR + PKCE
export const opencodeOAuthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>,
  reply: FastifyReply,
) => {
  const { code, state: stateParam, error } = req.query;

  if (error) {
    log.error('OpenCode OAuth auth error:', error);
    return reply.code(400).type('text/html').send(authResultPage('error', error));
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }

  let stateMcpId: unknown;
  let stateNonce: string;
  try {
    const decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
    stateMcpId = decoded.mcp;
    stateNonce = decoded.nonce;
  } catch {
    return reply.code(400).send({ error: 'Invalid state parameter' });
  }

  const pending = pendingOAuthFlows.get(stateNonce);
  if (!pending || Date.now() - pending.createdAt > OAUTH_FLOW_TTL_MS) {
    if (pending) pendingOAuthFlows.delete(stateNonce);
    return reply.code(400).send({ error: 'Invalid or expired OAuth state. Please try connecting again.' });
  }
  pendingOAuthFlows.delete(stateNonce);
  // The state is unsigned base64, so only the stored flow says which connector this is.
  if (stateMcpId !== pending.mcpId) {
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

    enqueueOAuthDelivery(userId, { mcpId, payload: credentialsPayload });

    return reply.type('text/html').send(authResultPage('success'));
  } catch (err) {
    const ax = err as any;
    const detail = ax?.response?.data ?? ax?.message ?? String(err);
    log.error(
      `OpenCode OAuth token exchange failed for ${mcpId}:`,
      typeof detail === 'string' ? detail : JSON.stringify(detail),
    );
    return reply.code(400).type('text/html').send(authResultPage('error', 'Could not exchange authorization code for tokens.'));
  }
};
