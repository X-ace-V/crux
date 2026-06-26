// services/session/subscriptionAuth.ts
//
// Drives opencode's provider OAuth flow for "bring your own subscription"
// (ChatGPT / GitHub Copilot / xAI Grok). All three resolved to method: "auto"
// against the 1.16.2 binary, meaning opencode completes the flow itself:
//   • openai / xai → spins up a localhost redirect listener; the user authorizes
//     in the browser and opencode auto-captures the redirect.
//   • github-copilot → device-code flow; `instructions` carries the code the user
//     types at github.com/login/device while opencode polls for approval.
//
// So the orchestration is: authorize() → open the url for the user → callback()
// which BLOCKS until opencode finishes the redirect/poll. opencode then writes
// the { type:'oauth', access, refresh, expires } credential into its auth.json,
// which we read back to mirror into Crux's encrypted per-user store.

import os from 'os';
import fs from 'fs';
import path from 'path';
import type { OpencodeClient } from '../../state.js';
import type { SubscriptionToken } from '../storage/subscriptions.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('SUB_AUTH');

export interface ProviderAuthMethod { type: 'oauth' | 'api'; label: string }
export interface OAuthAuthorization { url: string; method: 'auto' | 'code'; instructions: string }

// SDK RequestResult (ThrowOnError=false) wraps the payload in `.data`; some
// helpers return the bare value. Unwrap defensively, matching opencode.ts.
const unwrap = <T>(resp: any): T => (resp && 'data' in resp ? resp.data : resp) as T;

/** Per-provider auth methods opencode currently offers: { openai: [...], ... }. */
export const listAuthMethods = async (
  client: OpencodeClient,
): Promise<Record<string, ProviderAuthMethod[]>> => {
  const resp = await (client as any).provider.auth();
  return unwrap<Record<string, ProviderAuthMethod[]>>(resp) || {};
};

/**
 * Index (into the provider's method array) of the OAuth method to use. The index
 * is what authorize/callback expect as `method`. Discovered at runtime rather
 * than hardcoded so this keeps working as opencode reorders/adds methods.
 * preferHeadless picks the "(headless)" variant when a provider offers both
 * (e.g. ChatGPT browser vs headless) — browser is the default for desktop.
 */
export const findOAuthMethodIndex = (
  methods: ProviderAuthMethod[] | undefined,
  preferHeadless = false,
): { index: number; label: string } | null => {
  if (!methods?.length) return null;
  const oauthEntries = methods
    .map((m, index) => ({ ...m, index }))
    .filter((m) => m.type === 'oauth');
  if (oauthEntries.length === 0) return null;
  if (preferHeadless) {
    const headless = oauthEntries.find((m) => /headless|remote|vps/i.test(m.label));
    if (headless) return { index: headless.index, label: headless.label };
  }
  return { index: oauthEntries[0].index, label: oauthEntries[0].label };
};

/** Start the flow: returns the URL to open + how opencode will complete it. */
export const startOAuth = async (
  client: OpencodeClient,
  providerId: string,
  methodIndex: number,
): Promise<OAuthAuthorization> => {
  const resp = await (client as any).provider.oauth.authorize({
    path: { id: providerId },
    body: { method: methodIndex },
  });
  const authorization = unwrap<OAuthAuthorization>(resp);
  if (!authorization?.url) {
    throw new Error(`opencode returned no authorization URL for ${providerId}`);
  }
  return authorization;
};

/**
 * Block until opencode finishes the redirect capture (ChatGPT) or device-code
 * poll (Copilot / Grok) and persists the token. Returns true on success. All
 * providers we support resolve to method:"auto", so opencode owns completion and
 * no code is passed back.
 */
export const completeOAuth = async (
  client: OpencodeClient,
  providerId: string,
  methodIndex: number,
): Promise<boolean> => {
  const resp = await (client as any).provider.oauth.callback({
    path: { id: providerId },
    body: { method: methodIndex },
  });
  return unwrap<boolean>(resp) === true;
};

/** opencode's credential file. Honors XDG_DATA_HOME; default ~/.local/share. */
const getAuthJsonPath = (): string => {
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(dataHome, 'opencode', 'auth.json');
};

/**
 * Read the OAuth token opencode wrote for a provider after a successful flow (or
 * after a background refresh). Returns null if absent or not an oauth credential.
 */
export const readOAuthTokenFromAuthJson = (providerId: string): SubscriptionToken | null => {
  try {
    const raw = fs.readFileSync(getAuthJsonPath(), 'utf8');
    const all = JSON.parse(raw) as Record<string, any>;
    const entry = all?.[providerId];
    if (!entry || entry.type !== 'oauth' || !entry.access || !entry.refresh) return null;
    return { access: entry.access, refresh: entry.refresh, expires: Number(entry.expires) || 0 };
  } catch (err) {
    log.debug(`Could not read ${providerId} token from auth.json: ${(err as Error)?.message || err}`);
    return null;
  }
};

/** Seed a session's opencode server with a stored subscription token. */
export const injectSubscriptionToken = async (
  client: OpencodeClient,
  providerId: string,
  token: SubscriptionToken,
): Promise<void> => {
  await client.auth.set({
    path: { id: providerId },
    body: { type: 'oauth', access: token.access, refresh: token.refresh, expires: token.expires },
  });
};

/**
 * The models a connected subscription actually entitles, read live from the
 * server that holds the token. Returns:
 *   • string[]  — the entitled model ids (possibly empty → plan grants nothing)
 *   • null      — couldn't determine (no provider entry / call failed) → callers
 *                 should fail OPEN rather than wrongly reject a valid plan.
 */
export const fetchEntitledModels = async (
  client: OpencodeClient,
  providerId: string,
): Promise<string[] | null> => {
  try {
    const resp: any = await (client as any).config.providers();
    const data = resp?.data ?? resp;
    const list = Array.isArray(data?.providers) ? data.providers
      : (Array.isArray(data) ? data : []);
    const entry = list.find((p: any) => p?.id === providerId);
    if (!entry || !entry.models) return null;
    return Object.keys(entry.models);
  } catch {
    return null;
  }
};

/** Clear a provider's credential from a running opencode server. */
export const clearProviderAuth = async (client: OpencodeClient, providerId: string): Promise<void> => {
  // auth.set with an empty api credential is the cross-version way to blank a
  // provider; opencode treats an empty key as "not configured".
  await client.auth.set({ path: { id: providerId }, body: { type: 'api', key: '' } });
};

/**
 * Delete a provider's API-key credential from opencode's auth.json on disk.
 *
 * The SDK has no provider-auth-remove (only auth.set), and for opencode an
 * empty-key auth.set would BREAK keyless free models (a blank/bogus key →
 * AuthError, whereas absence is fine), so we edit the file directly. Only
 * `type: 'api'` entries are removed — OAuth subscription tokens are left intact.
 * Returns true if an entry was actually removed.
 */
export const removeProviderFromAuthJson = (providerId: string): boolean => {
  const file = getAuthJsonPath();
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const all = JSON.parse(raw) as Record<string, any>;
    const entry = all?.[providerId];
    if (!entry || entry.type !== 'api') return false;
    delete all[providerId];
    fs.writeFileSync(file, JSON.stringify(all, null, 2), 'utf8');
    return true;
  } catch (err) {
    log.debug(`Could not remove ${providerId} from auth.json: ${(err as Error)?.message || err}`);
    return false;
  }
};
