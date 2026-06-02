// services/mcp/revokeUpstream.ts
// Best-effort upstream OAuth-token revocation, run on full disconnect so a
// reconnect can't silently reuse the previous account's authorization. Deleting
// our local token row makes Crux forget the account, but the *provider* still
// has a live grant — so the next OAuth round-trips returns the same account
// without a fresh prompt. Revoking here kills that grant.
//
// Every branch is wrapped and never throws: revocation is hygiene, not a gate.
// A failed revoke must never block the local disconnect/delete that follows it.

import axios from 'axios';
import { getConnectorAuthData } from './connectors.js';
import { getMCPAuthConfig } from './mcpAuth.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MCP_REVOKE');
const TIMEOUT_MS = 5000;
const GOOGLE_CONNECTOR_ID = 'gmail';

export async function revokeUpstreamAuth(userId: string, id: string): Promise<void> {
  try {
    const config = getMCPAuthConfig(id);
    if (!config) return;

    const authData = await getConnectorAuthData(userId, id);
    if (!authData) return;
    const creds = (authData.credentials || {}) as Record<string, unknown>;

    // ── Google Workspace (local) — google-format token fields ──
    if (id === GOOGLE_CONNECTOR_ID) {
      const token = (creds.refresh_token as string) || (creds.access_token as string);
      if (!token) return;
      await axios.post(
        'https://oauth2.googleapis.com/revoke',
        new URLSearchParams({ token }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: TIMEOUT_MS, validateStatus: () => true },
      );
      log.info(`Revoked Google grant for ${id}`);
      return;
    }

    const accessToken = creds.accessToken as string | undefined;
    const refreshToken = creds.refreshToken as string | undefined;
    if (!accessToken && !refreshToken) return;

    // ── GitHub — OAuth App token deletion (needs the app's client credentials,
    // which only exist on the hosted backend; skipped on local where they're
    // absent). ──
    if (id === 'github') {
      if (config.clientId && config.clientSecret && accessToken) {
        const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
        await axios.delete(`https://api.github.com/applications/${config.clientId}/token`, {
          headers: { Authorization: `Basic ${basic}`, Accept: 'application/vnd.github+json' },
          data: { access_token: accessToken },
          timeout: TIMEOUT_MS,
          validateStatus: () => true,
        });
        log.info(`Revoked GitHub grant for ${id}`);
      }
      return;
    }

    // ── opencode_oauth (DCR clients, e.g. Notion/Canva) — discover the
    // revocation endpoint from the server's OAuth metadata, then revoke. ──
    if (config.authType === 'opencode_oauth' && config.url) {
      const origin = new URL(config.url).origin;
      const meta = await axios.get(`${origin}/.well-known/oauth-authorization-server`, {
        timeout: TIMEOUT_MS,
        validateStatus: () => true,
      });
      const revocationEndpoint = meta.data?.revocation_endpoint as string | undefined;
      if (!revocationEndpoint) return;

      const clientId = creds.dcrClientId as string | undefined;
      const clientSecret = creds.dcrClientSecret as string | undefined;
      const body: Record<string, string> = { token: (refreshToken || accessToken) as string };
      const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
      if (clientId && clientSecret) {
        headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
      } else if (clientId) {
        body.client_id = clientId;
      }
      await axios.post(revocationEndpoint, new URLSearchParams(body).toString(), {
        headers,
        timeout: TIMEOUT_MS,
        validateStatus: () => true,
      });
      log.info(`Revoked grant at ${revocationEndpoint} for ${id}`);
      return;
    }
  } catch (err) {
    log.warn(`Upstream revoke failed for ${id} (continuing): ${(err as Error)?.message}`);
  }
}
