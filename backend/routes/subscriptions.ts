// routes/subscriptions.ts
//
// "Bring your own subscription" (OAuth) endpoints — the sibling of routes/models.ts
// (bring your own API key). Lets a user power the app with a ChatGPT / GitHub
// Copilot / xAI Grok subscription they already pay for, instead of a metered key.
//
// Flow (all three providers resolve to opencode method:"auto"):
//   1. POST /:provider/connect   → opencode authorize() → return { url, instructions }
//   2. (frontend opens url; user authorizes in browser / enters device code)
//   3. POST /:provider/complete  → opencode callback() BLOCKS until done, then we
//                                  read the token from auth.json + store it encrypted
//
// connect + complete must hit the SAME opencode process (it holds the localhost
// redirect listener / device poll), so the flow is pinned to a session id.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  SUBSCRIPTION_PROVIDERS,
  isSubscriptionProvider,
  getSubscriptionStatus,
  getAllSubscriptionTokens,
  saveSubscription,
  setSubscriptionModels,
  deleteSubscription,
  updateSubscriptionToken,
} from '../services/storage/subscriptions.js';
import {
  listAuthMethods,
  findOAuthMethodIndex,
  startOAuth,
  completeOAuth,
  readOAuthTokenFromAuthJson,
  clearProviderAuth,
  fetchEntitledModels,
} from '../services/session/subscriptionAuth.js';
import {
  getBootSession,
  getAnySessionWithClient,
  getSession,
  claimBootSession,
  stopSession,
} from '../services/session/sessionManager.js';
import { performStart } from './sessions/startSession.js';
import type { SessionState } from '../state.js';
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SUBSCRIPTIONS_ROUTE');

const PROVIDER_NAMES: Record<string, string> = {
  openai: 'ChatGPT',
  'github-copilot': 'GitHub Copilot',
  xai: 'Grok',
};

// A connect flow that has been started but not completed. Keyed by user+provider.
interface PendingFlow { sessionId: string; methodIndex: number; methodLabel: string; createdAt: number }
const pendingFlows = new Map<string, PendingFlow>();
const PENDING_TTL_MS = 10 * 60 * 1000; // 10 min — plenty for a human login
const flowKey = (userId: string | undefined, provider: string) => `${userId || '__'}::${provider}`;

// Prefer the pre-warmed boot server (stable, unclaimed) for auth flows; fall back
// to any live session. We do NOT claim the boot session — it must stay alive
// across connect→complete, and claiming would hand it to the next chat.
const resolveAuthSession = (): SessionState | undefined => {
  const boot = getBootSession();
  if (boot?.client) return boot;
  return getAnySessionWithClient();
};

// ── GET /api/subscriptions — connected + available-to-connect ──
export const getSubscriptionsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = (req as any).authUser?.slug;

  // Opportunistically capture tokens opencode rotated on refresh, so our stored
  // mirror (and cloud sync) doesn't drift stale. Best-effort, never blocks.
  for (const { id } of getSubscriptionStatus(username)) {
    const fresh = readOAuthTokenFromAuthJson(id);
    if (fresh) updateSubscriptionToken(id, fresh, username);
  }

  const connected = new Map(getSubscriptionStatus(username).map((s) => [s.id, s]));

  // Live method availability from a running server, if one exists. Without a
  // server we still list the providers (just can't enumerate method labels).
  let methodsByProvider: Record<string, { type: string; label: string }[]> = {};
  const session = resolveAuthSession();
  if (session?.client) {
    try { methodsByProvider = await listAuthMethods(session.client); }
    catch (err) { log.warn(`listAuthMethods failed: ${(err as Error)?.message || err}`); }
  }

  const subscriptions = SUBSCRIPTION_PROVIDERS.map((id) => {
    const status = connected.get(id);
    const oauthMethods = (methodsByProvider[id] || [])
      .filter((m) => m.type === 'oauth')
      .map((m) => m.label);
    return {
      id,
      name: PROVIDER_NAMES[id] || id,
      connected: !!status,
      methodLabel: status?.methodLabel,
      connectedAt: status?.connectedAt,
      // Empty when no server is running to enumerate; the provider is still
      // offered — connect will resolve the method at flow time.
      oauthMethods,
      available: oauthMethods.length > 0 || !session,
    };
  });

  return reply.send({ subscriptions });
};

// ── POST /api/subscriptions/:provider/connect — start OAuth ──
interface ProviderParams { provider: string }
interface ConnectBody { headless?: boolean }

export const connectSubscriptionRoute = async (
  req: FastifyRequest<{ Params: ProviderParams; Body: ConnectBody }>,
  reply: FastifyReply,
) => {
  const { provider } = req.params;
  if (!isSubscriptionProvider(provider)) {
    return reply.code(400).send({ error: `"${provider}" is not a subscription-capable provider` });
  }

  const username = (req as any).authUser?.slug;
  const session = resolveAuthSession();
  if (!session?.client) {
    return reply.code(503).send({ error: 'No active session. Open the app and start a chat, then try connecting again.' });
  }

  let methods: Record<string, { type: 'oauth' | 'api'; label: string }[]>;
  try {
    methods = await listAuthMethods(session.client);
  } catch (err) {
    log.error(`listAuthMethods failed for ${provider}: ${(err as Error)?.message || err}`);
    return reply.code(502).send({ error: 'Could not reach the model engine to start sign-in. Try again.' });
  }

  const pick = findOAuthMethodIndex(methods[provider], req.body?.headless === true);
  if (!pick) {
    return reply.code(400).send({ error: `${PROVIDER_NAMES[provider] || provider} subscription sign-in is not available in this version.` });
  }

  try {
    const authorization = await startOAuth(session.client, provider, pick.index);
    pendingFlows.set(flowKey(username, provider), {
      sessionId: session.sessionId,
      methodIndex: pick.index,
      methodLabel: pick.label,
      createdAt: Date.now(),
    });
    log.info(`Started OAuth for ${provider} (method "${pick.label}") on session ${session.sessionId}`);
    return reply.send({
      url: authorization.url,
      method: authorization.method,
      instructions: authorization.instructions,
      methodLabel: pick.label,
    });
  } catch (err) {
    log.error(`startOAuth failed for ${provider}: ${(err as Error)?.message || err}`);
    return reply.code(502).send({ error: 'Could not start subscription sign-in. Try again.' });
  }
};

// ── POST /api/subscriptions/:provider/complete — await + persist ──
// NOTE: this request BLOCKS while the user authorizes in their browser (opencode
// awaits the redirect/device poll), so it can legitimately take tens of seconds.
export const completeSubscriptionRoute = async (
  req: FastifyRequest<{ Params: ProviderParams }>,
  reply: FastifyReply,
) => {
  const { provider } = req.params;
  if (!isSubscriptionProvider(provider)) {
    return reply.code(400).send({ error: `"${provider}" is not a subscription-capable provider` });
  }

  const username = (req as any).authUser?.slug;
  const key = flowKey(username, provider);
  const flow = pendingFlows.get(key);
  if (!flow || Date.now() - flow.createdAt > PENDING_TTL_MS) {
    pendingFlows.delete(key);
    return reply.code(400).send({ error: 'Sign-in expired or was not started. Please connect again.' });
  }

  // Must use the SAME opencode process that started the flow.
  const session = getSession(flow.sessionId);
  if (!session?.client) {
    pendingFlows.delete(key);
    return reply.code(409).send({ error: 'The sign-in session ended before completing. Please connect again.' });
  }

  let ok = false;
  try {
    ok = await completeOAuth(session.client, provider, flow.methodIndex);
  } catch (err) {
    log.error(`completeOAuth failed for ${provider}: ${(err as Error)?.message || err}`);
    return reply.code(502).send({ error: 'Sign-in did not complete. Try again.' });
  }
  if (!ok) {
    return reply.code(400).send({ error: 'Authorization was not completed in the browser.' });
  }

  // opencode persisted the credential to auth.json — mirror it into Crux's store.
  const token = readOAuthTokenFromAuthJson(provider);
  if (!token) {
    log.error(`completeOAuth ok but no token in auth.json for ${provider}`);
    return reply.code(500).send({ error: 'Signed in, but the credential could not be saved. Try again.' });
  }

  pendingFlows.delete(key);

  // Save FIRST (models filled in below) so the provider counts as "subscribed"
  // before we re-warm — that makes the fresh boot drop this provider's api-key
  // env (an empty key would shadow the oauth) and use the auth.json oauth instead.
  saveSubscription(provider, token, flow.methodLabel, [], username);

  // A subscription's OAuth credential only takes effect on a server SPAWNED after
  // the token is in auth.json AND with the api-key env absent — injecting into the
  // already-running flow/boot server does NOT apply it (it keeps reporting the
  // un-narrowed catalog and chat finds no usable credential). So tear down the
  // stale boot and re-warm a FRESH one: now that the provider is subscribed, it
  // spawns with the key env deleted and reads the oauth from auth.json. The next
  // chat adopts this oauth-aware boot, the next connect reuses it, and we read the
  // correctly narrowed model list from it.
  const oldBoot = claimBootSession();
  if (oldBoot) {
    try { await stopSession(oldBoot.sessionId); }
    catch (err) { log.warn(`stop stale boot after ${provider} connect failed: ${(err as Error)?.message || err}`); }
  }

  const userId = (req as any).authUser?.id as string | undefined;
  let freshClient = session.client; // fallback to the flow server if re-warm fails
  if (userId && username) {
    try {
      await performStart(userId, username);  // spawns + registers a fresh boot
      const fresh = getBootSession();
      if (fresh?.client) freshClient = fresh.client;
    } catch (err) {
      log.error(`re-warm boot after ${provider} connect failed: ${(err as Error)?.message || err}`);
    }
  }

  // Capture the entitled models from the FRESH (oauth-aware) server and cache them
  // on the saved record so the picker shows exactly the plan's models. Best-effort.
  const entitled = await fetchEntitledModels(freshClient, provider);
  if (entitled && entitled.length) setSubscriptionModels(provider, entitled, username);

  const status = getSubscriptionStatus(username).find((s) => s.id === provider);
  return reply.send({ connected: true, provider: { id: provider, name: PROVIDER_NAMES[provider] || provider, ...status } });
};

// ── DELETE /api/subscriptions/:provider — disconnect ──
export const disconnectSubscriptionRoute = async (
  req: FastifyRequest<{ Params: ProviderParams }>,
  reply: FastifyReply,
) => {
  const { provider } = req.params;
  if (!isSubscriptionProvider(provider)) {
    return reply.code(400).send({ error: `"${provider}" is not a subscription-capable provider` });
  }

  const username = (req as any).authUser?.slug;
  const removed = deleteSubscription(provider, username);
  if (!removed) {
    return reply.code(404).send({ error: `No ${PROVIDER_NAMES[provider] || provider} subscription connected` });
  }

  for (const [, s] of globalState.sessions) {
    if (s.client) {
      try { await clearProviderAuth(s.client, provider); }
      catch (err) { log.warn(`clear ${provider} on ${s.sessionId} failed: ${(err as Error)?.message || err}`); }
    }
  }

  return reply.send({ success: true });
};

// Exposed for session injection (seed a fresh session with all connected subs).
export { getAllSubscriptionTokens };
