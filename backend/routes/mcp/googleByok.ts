// routes/mcp/googleByok.ts
// BYOK (Bring-Your-Own-OAuth-Client) for Google Workspace.
//
// Why this exists: Google requires a paid CASA security assessment to verify
// restricted scopes (Gmail, Drive). To dodge that without selling out users,
// each user pastes their own OAuth Client ID / Secret from their own GCP
// project; Crux just orchestrates the flow. No verification needed because
// each user is their own app's owner.
//
// Endpoints:
//   GET    /api/mcp/google/credentials     — { hasByok, hasTokens, capabilities? }
//   POST   /api/mcp/google/credentials     — { clientId, clientSecret } → saves BYOK
//   DELETE /api/mcp/google/credentials     — wipes everything (BYOK + tokens + caps)
//   POST   /api/mcp/google/recheck         — re-runs preflight, returns updated map

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  hasGoogleByokCredentials,
  hasGoogleWorkspaceCredentials,
  saveGoogleByokCredentials,
  getGoogleByokCredentials,
  saveGoogleCapabilities,
  getGoogleCapabilities,
  generateCustomOAuthUrl,
} from '../../services/mcp/mcpAuth.js';
import { getConnectorAuthData, disconnectConnector } from '../../services/mcp/connectors.js';
import { runGooglePreflight, type GoogleCapabilityMap } from '../../services/mcp/googlePreflight.js';
import { getLocalBackendUrl } from '../../utils/localBackendUrl.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('GOOGLE_BYOK');

const GMAIL = 'gmail';

// The redirect URI Google posts the auth code back to. Lives on the local
// backend because BYOK token exchange needs the user-supplied client_secret
// stored in local SQLite. Distinct path from `/api/mcp/oauth/callback` so the
// hosted callback (GitHub) doesn't collide. Surfaced in the Setup Guide UI
// so the user can paste it into their OAuth client's "Authorized redirect
// URIs" (for Web client type) — Desktop client type accepts any loopback
// automatically.
const localCallbackUrl = (): string => `${getLocalBackendUrl()}/api/mcp/google/oauth/callback`;

// GET /api/mcp/google/credentials
export const getGoogleByokStatusRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const hasByok = await hasGoogleByokCredentials(userId);
  const hasTokens = await hasGoogleWorkspaceCredentials(userId);
  const capabilities = await getGoogleCapabilities(userId);

  return {
    hasByok,
    hasTokens,
    capabilities: capabilities || null,
    redirectUri: localCallbackUrl(),
  };
};

// GET /api/mcp/google/oauth/start
// Local-only OAuth start that uses the user's BYOK keys and a local callback.
// Custom_oauth start for non-gmail connectors (GitHub) still goes through
// hosted; this one is gmail-specific.
export const googleOauthStartRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  if (!(await hasGoogleByokCredentials(userId))) {
    return reply.code(400).send({
      error: 'byok_required',
      message: 'Save your Google Client ID and Client Secret first.',
    });
  }

  const callbackUrl = localCallbackUrl();
  const authUrl = await generateCustomOAuthUrl('gmail', callbackUrl, userId);
  if (!authUrl) {
    return reply.code(500).send({
      error: 'oauth_url_failed',
      message: 'Could not build the Google sign-in URL. Re-check your saved keys.',
    });
  }
  return { authUrl, redirectUri: callbackUrl };
};

// POST /api/mcp/google/credentials  body: { clientId, clientSecret }
export const saveGoogleByokRoute = async (
  req: FastifyRequest<{ Body: { clientId?: string; clientSecret?: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const { clientId, clientSecret } = (req.body || {}) as { clientId?: string; clientSecret?: string };
  if (!clientId || !clientSecret || !clientId.trim() || !clientSecret.trim()) {
    return reply.code(400).send({
      error: 'invalid_credentials',
      message: 'Both Client ID and Client Secret are required.',
    });
  }

  // Sanity-check the client_id shape. Google IDs end in
  // ".apps.googleusercontent.com". Catching this here prevents a totally
  // wrong paste from making it all the way to Google's consent screen.
  const idTrim = clientId.trim();
  if (!idTrim.includes('.apps.googleusercontent.com')) {
    return reply.code(400).send({
      error: 'invalid_credentials',
      message: 'That Client ID does not look like a Google OAuth Client ID. It should end in ".apps.googleusercontent.com". Double-check you copied the right value from the OAuth 2.0 Client IDs section.',
    });
  }

  await saveGoogleByokCredentials(userId, idTrim, clientSecret.trim());
  log.info('BYOK credentials saved');
  return { success: true };
};

// DELETE /api/mcp/google/credentials
export const clearGoogleByokRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  // Wipe everything in one go — BYOK keys + tokens + capabilities all live in
  // the same encrypted blob, so dropping the row is the cleanest reset.
  await disconnectConnector(userId, GMAIL);
  log.info('BYOK credentials + tokens cleared');
  return { success: true };
};

// POST /api/mcp/google/recheck
export const recheckGoogleCapabilitiesRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const stored = await getConnectorAuthData(userId, GMAIL);
  const byok = await getGoogleByokCredentials(userId);

  if (!byok.clientId || !byok.clientSecret) {
    return reply.code(400).send({
      error: 'byok_missing',
      message: 'Save your Google Client ID and Secret first.',
    });
  }
  const accessToken = stored?.credentials?.access_token as string | undefined;
  const refreshToken = stored?.credentials?.refresh_token as string | undefined;
  if (!accessToken) {
    return reply.code(400).send({
      error: 'not_connected',
      message: 'Connect Google first — there is no access token to check against.',
    });
  }

  let capabilities: GoogleCapabilityMap;
  try {
    capabilities = await runGooglePreflight({
      clientId: byok.clientId,
      clientSecret: byok.clientSecret,
      accessToken,
      refreshToken,
    });
  } catch (err) {
    log.error('Preflight error:', (err as Error)?.message);
    return reply.code(500).send({
      error: 'preflight_failed',
      message: 'Could not contact Google to run the check. Check your internet connection and try again.',
    });
  }

  await saveGoogleCapabilities(userId, capabilities);
  return { capabilities };
};

// Helper used by the OAuth callback to run preflight immediately after token
// issuance and stash the map. Kept here (not in oauthFlows) so the OAuth
// module doesn't pick up a heavy googleapis import.
export const runPreflightAfterConnect = async (userId: string): Promise<void> => {
  try {
    const stored = await getConnectorAuthData(userId, GMAIL);
    const byok = await getGoogleByokCredentials(userId);
    const accessToken = stored?.credentials?.access_token as string | undefined;
    const refreshToken = stored?.credentials?.refresh_token as string | undefined;
    if (!byok.clientId || !byok.clientSecret || !accessToken) return;

    const capabilities = await runGooglePreflight({
      clientId: byok.clientId,
      clientSecret: byok.clientSecret,
      accessToken,
      refreshToken,
    });
    await saveGoogleCapabilities(userId, capabilities);
    log.info('Preflight complete');
  } catch (err) {
    log.warn('Post-connect preflight failed:', (err as Error)?.message);
  }
};
