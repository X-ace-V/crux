// server-hosted.ts
// Hosted backend entry point — runs on Render/Railway. Owns better-auth,
// Postgres (Prisma), MCP OAuth callbacks, channel adapters (TG/Discord/WA),
// admin dashboard, and the analytics writer. The Electron-bundled local
// backend uses server-local.ts instead — different entry, slimmer deps,
// no Postgres / no channels / no admin.
//
// IMPORTANT: ./config/env.js must be the FIRST import — it loads the right .env file
// based on NODE_ENV and resolves LOG_LEVEL before anything else reads process.env.
import { NODE_ENV, LOG_LEVEL, APP_VERSION, backendSecret } from './config/env.js';
import './utils/silenceNoisyLogs.js'; // strip libsignal's per-message session-dump noise
import { isLocalRuntime, isHostedRuntime } from './config/runtime.js';

// Register the analytics sink for this runtime (before any code calls event.record).
// Hosted pulls the Neon-backed writer; local pulls the HTTP forwarder. The two files
// are separated so the local esbuild bundle can strip `@neondatabase/serverless`
// entirely — the forbidden-imports plugin (C4) enforces this.
if (isLocalRuntime()) {
  await import('./services/analytics/forwarder.js');
} else {
  await import('./services/analytics/writer.js');
}

import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fs from 'fs';
import path from 'path';
import {
  PORT,
  CRUX_DATA_DIR,
  getUserPaths,
  isAllowedExtensionOrigin,
  OPENCODE_CMD,
  getOpencodeVersion,
} from './config.js';
import { registerRoutes } from './routes/index.js';
import { registerAdminRoutes } from './routes/admin/index.js';
import { initAnalytics, event, errorTracker, recordHttp, flushAnalyticsNow, startAnalyticsMaintenance, stopAnalyticsMaintenance } from './services/analytics/index.js';
import { globalState } from './state.js';
import { ensureCruxRootDir } from './services/storage/storage.js';
import { requireAuth, resolveAuth } from './auth/authMiddleware.js';
import { isDbConnectivityError, SERVICE_UNAVAILABLE_MESSAGE, SERVICE_UNAVAILABLE_CODE } from './lib/dbErrors.js';
import { isDbReachable } from './lib/dbHealth.js';
import { initDatabase, runDbContextSync } from './services/storage/database.js';
import { markUserActive } from './services/storage/activeUsers.js';
import {
  stopAllSessions,
  sweepStaleOpencodePorts,
  startPortReconciler,
  stopPortReconciler,
} from './services/session/sessionManager.js';
import { startMemoryMaintenance, stopMemoryMaintenance } from './services/ai/memoryMaintenance.js';
import { loadMCPAuthConfigs } from './services/mcp/mcpAuth.js';
import { ensureEncryptionKey } from './lib/encryption.js';
import { startAuthGc, stopAuthGc } from './lib/authGc.js';
import {
  startPurchaseConfirmationWorker,
  stopPurchaseConfirmationWorker,
} from './services/email/purchaseConfirmation.js';
import { createLogger, setLoggerErrorHandler } from './utils/logger.js';
import { isDodoEnabled } from './payments/dodoClient.js';
import { GLOBAL_RATE_LIMIT, rateLimitKeyGenerator } from './middleware/rateLimit.js';

import { startSSEHeartbeat, stopSSEHeartbeat } from './services/sse.js';
import { TelegramService } from './channels/telegram/telegramService.js';
import { DiscordService } from './channels/discord/discordService.js';
import { registerAdapter, SHARED_OWNER } from './channels/channelRouter.js';
import { getCorsOrigins } from './utils/corsOrigins.js';

const log = createLogger('SERVER');
const httpLog = createLogger('HTTP');

const fastify = Fastify({ logger: false, trustProxy: true });

// ── Limits ──
const MAX_UPLOAD_SIZE_BYTES = 30 * 1024 * 1024;
const RATE_LIMIT_FALLBACK_TTL_MS = 60000;
const USER_DATABASE_FILENAME = 'crux.db';

// ── Route Checks ──
const isApiRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/');
const isAuthRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/auth/');
const isChromeMcpProxyRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/chrome-mcp');
const isAdminRoute = (requestUrl: string): boolean => requestUrl.startsWith('/admin/');
const isHealthRoute = (requestUrl: string): boolean => requestUrl === '/api/health' || requestUrl.startsWith('/api/health?');
const isSessionStateRoute = (requestUrl: string): boolean => requestUrl === '/api/session-state' || requestUrl.startsWith('/api/session-state?');
const isVersionPolicyRoute = (requestUrl: string): boolean => requestUrl === '/api/version-policy' || requestUrl.startsWith('/api/version-policy?');

const isMcpOauthCallbackRoute = (requestUrl: string): boolean => {
  return requestUrl.startsWith('/api/mcp/oauth/callback')
    || requestUrl.startsWith('/api/mcp/opencode-oauth/callback');
};

// Discord redirects the user's *system* browser back here after consent —
// that browser has no Crux session cookie. The handler authenticates the
// caller via the signed `state` param (encoded userId + ts), so the global
// API-auth gate must let it through. Same shape as the MCP callback above.
const isChannelOauthCallbackRoute = (requestUrl: string): boolean => {
  return requestUrl.startsWith('/api/channels/discord/oauth/callback');
};

// Channel bridge endpoints used by the user's local backend, authenticated
// via the hosted-issued JWT (same primitive as /api/mcp/oauth/drain). The
// route handlers verify the bearer token themselves — bypass the better-auth
// session-cookie gate.
const isChannelBridgeRoute = (requestUrl: string): boolean => {
  return requestUrl.startsWith('/api/channels/bridge/');
};

const isMcpOauthDrainRoute = (requestUrl: string): boolean => {
  return requestUrl === '/api/mcp/oauth/drain' || requestUrl.startsWith('/api/mcp/oauth/drain?');
};

// Cloud-device endpoints (pairing register/claim, token refresh, config
// push). Same primitive as the channel bridge: the handlers verify a
// hosted-issued JWT bearer themselves — except pairing/claim, which is
// authenticated by the pairing-code hash it carries (the code is the
// capability; hosted only ever stores its hash).
const isCloudDeviceRoute = (requestUrl: string): boolean => {
  return requestUrl.startsWith('/api/cloud/');
};

const isAnalyticsIngestRoute = (requestUrl: string): boolean => {
  return requestUrl === '/api/analytics/events'
    || requestUrl.startsWith('/api/analytics/events?')
    || requestUrl === '/api/analytics/errors'
    || requestUrl.startsWith('/api/analytics/errors?');
};

const isInternalRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/internal/');

const isBillingWebhookRoute = (requestUrl: string): boolean => {
  // Dodo signs its requests with HMAC (see payments/dodoClient.ts); there is
  // no session cookie or bearer token to authenticate. The signature check
  // inside the handler IS the auth.
  return requestUrl === '/api/billing/webhooks/dodo'
    || requestUrl.startsWith('/api/billing/webhooks/dodo?');
};

const isLandingPurchaseRoute = (requestUrl: string): boolean => {
  if (requestUrl === '/api/landing/purchase/start' || requestUrl.startsWith('/api/landing/purchase/start?')) return true;
  if (requestUrl === '/api/landing/purchase/verify' || requestUrl.startsWith('/api/landing/purchase/verify?')) return true;
  if (requestUrl === '/api/landing/purchase/status' || requestUrl.startsWith('/api/landing/purchase/status?')) return true;
  return false;
};

const isPairBootstrapRoute = (requestUrl: string): boolean => {
  // /api/pair/start creates a pending pairing (no user context — the pairingId
  // IS the capability); /api/pair/poll is the extension's long-poll, keyed by
  // the same pairingId. /api/pair/complete is NOT exempt — it mints the token
  // and requires the desktop's session cookie.
  if (requestUrl === '/api/pair/start' || requestUrl.startsWith('/api/pair/start?')) return true;
  if (requestUrl === '/api/pair/poll' || requestUrl.startsWith('/api/pair/poll?')) return true;
  return false;
};

const shouldRequireApiAuth = (requestUrl: string): boolean => {
  if (isAdminRoute(requestUrl)) return false;        // admin routes use Bearer token, not better-auth
  if (!isApiRoute(requestUrl)) return false;
  if (isAuthRoute(requestUrl)) return false;
  if (isChromeMcpProxyRoute(requestUrl)) return false;
  if (isMcpOauthCallbackRoute(requestUrl)) return false;
  if (isChannelOauthCallbackRoute(requestUrl)) return false; // discord.com → us, no cookie; state param authenticates
  if (isChannelBridgeRoute(requestUrl)) return false; // local backend uses Bearer JWT
  if (isCloudDeviceRoute(requestUrl)) return false;  // device JWT / pairing-code hash, verified in handlers
  if (isMcpOauthDrainRoute(requestUrl)) return false; // local backend uses Bearer JWT, not session cookie
  if (isAnalyticsIngestRoute(requestUrl)) return false; // same - local forwarder uses Bearer JWT
  if (isInternalRoute(requestUrl)) return false;     // localhost-only, called by opencode plugin subprocess
  if (isHealthRoute(requestUrl)) return false;       // liveness probe (Electron spawner + hosted uptime)
  if (isSessionStateRoute(requestUrl)) return false; // public auth probe — computes its own auth/DB verdict
  if (isVersionPolicyRoute(requestUrl)) return false; // public boot version poll — read-only, no auth
  if (isPairBootstrapRoute(requestUrl)) return false; // pairing start/poll - gated by pairingId, not auth
  if (isBillingWebhookRoute(requestUrl)) return false; // Dodo webhook - HMAC-authenticated inside handler
  if (isLandingPurchaseRoute(requestUrl)) return false; // public landing purchase flow - OTP/payment gated
  return true;
};

// ── Helpers ──
const isAllowedCorsOrigin = (origin?: string): boolean => {
  if (!origin) return true;
  // Chrome extensions are pinned to the Crux extension ID (see config.ts).
  // The hosted backend serves /api/pair/*, /api/auth/*, and /api/local-token/issue
  // to the extension; locking the origin here prevents any other installed
  // extension from minting tokens or starting a pairing flow against our hosted.
  if (origin.startsWith('chrome-extension://')) return isAllowedExtensionOrigin(origin);
  return getCorsOrigins().includes(origin);
};

const getRateLimitRetryAfterSeconds = (ttlMs?: number): number => {
  return Math.ceil((ttlMs || RATE_LIMIT_FALLBACK_TTL_MS) / 1000);
};

const logHttpResponse = (requestMethod: string, requestUrl: string, statusCode: number, elapsedMs: number): void => {
  // SSE 401s are expected when the frontend hasn't authenticated yet — suppress to avoid log spam
  if (statusCode === 401 && requestUrl === '/api/events') return;
  // MCP clients probe the chrome-mcp endpoint with GET before falling back to POST;
  // the route returns 405 by design. Suppress so access logs aren't noisy with expected probes.
  if (statusCode === 405 && requestMethod === 'GET' && requestUrl === '/api/chrome-mcp') return;

  const logLine = `${requestMethod} ${requestUrl} ${statusCode} ${elapsedMs}ms`;
  // Production stdout stays clean: only failures (4xx/5xx) print at info+ levels.
  // 2xx/3xx happen on every successful request — they're firehose noise. The full
  // sample (10% of successes, 100% of failures) is captured in the analytics
  // http_requests table by recordHttp() in the onResponse hook.
  if (statusCode >= 500) {
    httpLog.error(logLine);
  } else if (statusCode >= 400) {
    httpLog.warn(logLine);
  } else {
    httpLog.debug(logLine);
  }
};
// ── Channel Auto-Reconnect (per-user) ──
// Each Crux user runs their own isolated bot/phone (own credentials, own
// adapter instance). At boot we resurrect every user whose stored row says
// "connected" so messages keep flowing through a server restart without the
// user having to log back in and re-supply their bot token.
//
// WhatsApp resurrects from each user's own slug dir (Crux/<slug>/channels/
// whatsapp-auth — Baileys auto-pulls creds from disk). Telegram/Discord
// resurrect from per-user encrypted bot tokens in user_channel_credentials.
// Failures are logged but never crash boot — a single bad user shouldn't
// block startup.

// ── Shared deploy-wide bots ──
// One TELEGRAM_BOT_TOKEN / DISCORD_BOT_TOKEN env token serves every user
// through a single instance registered under SHARED_OWNER — Telegram allows
// exactly one getUpdates poller per token, so a second instance on the same
// token kills the first with a 409 Conflict. Per-user isolation is unaffected:
// inbound routing resolves the Crux user from ChannelLink, not from the
// adapter's owner.

const sharedEnvToken = (envVar: 'TELEGRAM_BOT_TOKEN' | 'DISCORD_BOT_TOKEN'): string | null =>
  (backendSecret(envVar) || '').trim() || null;

const startSharedChannelAdapters = async (): Promise<void> => {
  const telegramToken = sharedEnvToken('TELEGRAM_BOT_TOKEN');
  if (telegramToken) {
    try {
      const service = new TelegramService(telegramToken, SHARED_OWNER, '', { suppressInitErrors: true });
      await service.initialize();
      registerAdapter(service);
      log.info('Shared Telegram bot started (deploy-wide token)');
    } catch (err) {
      log.warn(`Shared Telegram bot failed to start: ${(err as Error)?.message}`);
    }
  }

  const discordToken = sharedEnvToken('DISCORD_BOT_TOKEN');
  if (discordToken) {
    try {
      const service = new DiscordService(discordToken, SHARED_OWNER, '', { suppressInitErrors: true });
      await service.initialize();
      registerAdapter(service);
      log.info('Shared Discord bot started (deploy-wide token)');
    } catch (err) {
      log.warn(`Shared Discord bot failed to start: ${(err as Error)?.message}`);
    }
  }
};

const reconnectPreviouslyConnectedAdapters = async (): Promise<void> => {
  const { listConnectedUsers, markUserChannelConnected } =
    await import('./services/storage/userChannelCredentials.js');

  // A token may only run one instance. Rows holding the shared env token are
  // legacy artifacts of the old per-user env fallback — the SHARED_OWNER
  // singleton owns that token now, so mark them disconnected (self-heal)
  // instead of resurrecting a conflicting poller. The same dedupe applies to
  // a token duplicated across users: first row (most recent boot order) wins.
  const resurrectChannel = async (
    channelType: 'telegram' | 'discord',
    sharedToken: string | null,
    startAdapter: (botToken: string, cruxUserId: string) => Promise<void>,
  ): Promise<void> => {
    const rows = await listConnectedUsers(channelType).catch(() => []);
    const startedTokens = new Set<string>(sharedToken ? [sharedToken] : []);
    const label = channelType === 'telegram' ? 'Telegram' : 'Discord';
    let connected = 0, skipped = 0, failed = 0;
    for (const row of rows) {
      if (startedTokens.has(row.botToken)) {
        await markUserChannelConnected(row.cruxUserId, channelType, null, false).catch(() => {});
        skipped++;
        continue;
      }
      try {
        await startAdapter(row.botToken, row.cruxUserId);
        startedTokens.add(row.botToken);
        connected++;
      } catch (err) {
        failed++;
        log.warn(`${label} resurrect failed for user=${row.cruxUserId}: ${(err as Error)?.message}`);
      }
    }
    // One summary line instead of one per account; hosted may serve thousands.
    if (rows.length) log.info(`${label} resurrect: ${connected} connected, ${skipped} skipped, ${failed} failed`);
  };

  await resurrectChannel('telegram', sharedEnvToken('TELEGRAM_BOT_TOKEN'), async (botToken, cruxUserId) => {
    const service = new TelegramService(botToken, cruxUserId, '', { suppressInitErrors: true });
    await service.initialize();
    registerAdapter(service);
  });

  await resurrectChannel('discord', sharedEnvToken('DISCORD_BOT_TOKEN'), async (botToken, cruxUserId) => {
    const service = new DiscordService(botToken, cruxUserId, '', { suppressInitErrors: true });
    await service.initialize();
    registerAdapter(service);
  });

  // ── Email (BYOK mailbox per user) ──
  // Re-open an IMAP IDLE listener for every account that was connected at last
  // shutdown. One bad account never blocks the others or boot. Dynamic imports
  // keep imapflow/mailparser out of code paths that don't touch email.
  try {
    const { listConnectedEmailAccounts } = await import('./services/storage/emailAccounts.js');
    const { EmailService } = await import('./channels/email/emailService.js');
    const accounts = await listConnectedEmailAccounts().catch(() => []);
    let connected = 0, failed = 0;
    for (const account of accounts) {
      try {
        const service = new EmailService(account, { suppressInitErrors: true });
        await service.initialize();
        registerAdapter(service);
        connected++;
      } catch (err) {
        failed++;
        log.warn(`Email resurrect failed for user=${account.cruxUserId}: ${(err as Error)?.message}`);
      }
    }
    if (accounts.length) log.info(`Email resurrect: ${connected} connected, ${failed} failed`);
  } catch (err) {
    log.warn('Email resurrect sweep failed:', (err as Error)?.message);
  }

  try {
    await migrateLegacyWhatsAppAuthDirs();
    await resurrectWhatsAppAdapters();
  } catch (err) {
    log.warn('WhatsApp resurrect sweep failed:', (err as Error)?.message);
  }
};

// ── WhatsApp auth-dir migration ──
// Pairings used to live at CRUX_DATA_DIR/whatsapp-auth/<cruxUserId> — outside
// the owning user's slug dir and keyed by a volatile identity (a cloud
// re-pair rotates the cruxUserId and orphans the phone pairing). Move each
// legacy dir into Crux/<slug>/channels/whatsapp-auth; empty leftovers (auth
// wiped after a logout) are deleted, unresolvable owners are left in place so
// no pairing data is ever destroyed silently.
const migrateLegacyWhatsAppAuthDirs = async (): Promise<void> => {
  const legacyRoot = path.join(CRUX_DATA_DIR, 'whatsapp-auth');
  if (!fs.existsSync(legacyRoot)) return;
  const { resolveSlug } = await import('./channels/sessionHelpers.js');

  for (const entry of fs.readdirSync(legacyRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const legacyDir = path.join(legacyRoot, entry.name);
    if (fs.readdirSync(legacyDir).length === 0) {
      fs.rmdirSync(legacyDir);
      continue;
    }
    const slug = await resolveSlug(entry.name); // legacy dir name is a cruxUserId
    if (!slug) {
      log.warn(`whatsapp-auth migration: no slug resolves for owner=${entry.name} - leaving ${legacyDir} in place`);
      continue;
    }
    const targetDir = getUserPaths(slug).whatsappAuthDir;
    if (fs.existsSync(targetDir)) {
      log.warn(`whatsapp-auth migration: ${slug} already has an auth dir - leaving legacy copy at ${legacyDir}`);
      continue;
    }
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.renameSync(legacyDir, targetDir);
    log.info(`whatsapp-auth migrated into slug dir for ${slug} (was owner=${entry.name})`);
  }

  if (fs.readdirSync(legacyRoot).length === 0) fs.rmdirSync(legacyRoot);
};

const resurrectWhatsAppAdapters = async (): Promise<void> => {
  const { WhatsAppService } = await import('./channels/whatsapp/whatsappService.js');
  const { prisma } = await import('./lib/prisma.js');

  let connected = 0, pending = 0, failed = 0, total = 0;
  for (const entry of fs.readdirSync(CRUX_DATA_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const slug = entry.name;
    const authDir = getUserPaths(slug).whatsappAuthDir;
    if (!fs.existsSync(authDir)) continue;

    // creds.json is Baileys' completed-pairing marker. A dir without it is a
    // QR session that never finished — resurrecting it just emits a QR nobody
    // is watching and keeps the dir alive forever. Clean it up instead.
    if (!fs.existsSync(path.join(authDir, 'creds.json'))) {
      fs.rmSync(authDir, { recursive: true, force: true });
      log.debug(`WhatsApp: removed credential-less auth dir for ${slug} (pairing never completed)`);
      continue;
    }

    const userRecord = await prisma.user.findUnique({ where: { slug }, select: { id: true } });
    if (!userRecord) {
      log.warn(`WhatsApp resurrect skipped for ${slug}: no user record for slug`);
      continue;
    }

    total++;
    try {
      const service = new WhatsAppService(userRecord.id, slug);
      await service.initialize();
      // initialize() returns before the first 'open' event; register either
      // way so in-service reconnect owns recovery, then tally the outcome.
      const opened = await service.whenConnected();
      registerAdapter(service);
      if (opened) connected++; else pending++;
    } catch (err) {
      failed++;
      log.warn(`WhatsApp resurrect failed for ${slug}: ${(err as Error)?.message}`);
    }
  }
  // One summary line instead of one per account; hosted may serve thousands.
  if (total) log.info(`WhatsApp resurrect: ${connected} connected, ${pending} pending reconnect, ${failed} failed`);
};

const shutdownAllAdapters = async (): Promise<void> => {
  const { allAdapters } = await import('./channels/channelRouter.js');
  for (const adapter of allAdapters()) {
    try { await adapter.shutdown(); } catch {}
  }
};

// Dodo's webhook HMAC is computed over the exact raw request bytes it sent.
// Fastify's default parser discards those bytes, so re-serializing req.body
// (JSON.stringify) can differ by whitespace/key-order/unicode and break
// verification. Wrap the default (secure) JSON parser so every other route
// keeps identical behaviour, but stash the raw string on the webhook request
// so payments/webhook.ts can verify against exactly what Dodo signed.
// Keep Fastify's default prototype/constructor-poisoning protection ('error');
// only reason for a custom parser here is to also capture the raw webhook body.
const defaultJsonParser = fastify.getDefaultJsonParser('error', 'error');
fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
  if (typeof req.url === 'string' && req.url.startsWith('/api/billing/webhooks/dodo')) {
    (req as unknown as { rawBody?: string }).rawBody =
      typeof body === 'string' ? body : (body as Buffer).toString('utf8');
  }
  defaultJsonParser(req, body as string, done);
});

await fastify.register(cors, {
  origin: (origin, cb) => {
    if (isAllowedCorsOrigin(origin)) {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
});

await fastify.register(multipart, {
  limits: {
    fileSize: MAX_UPLOAD_SIZE_BYTES,
  },
});

// ── Rate Limiting ──
await fastify.register(rateLimit, {
  max: GLOBAL_RATE_LIMIT.max,
  timeWindow: GLOBAL_RATE_LIMIT.timeWindow,
  keyGenerator: rateLimitKeyGenerator,
  allowList: [],
  errorResponseBuilder: (_req, context) => ({
    statusCode: 429,
    error: 'Too Many Requests',
    message: `Rate limit exceeded - try again in ${getRateLimitRetryAfterSeconds(context.ttl)}s`,
    retryAfter: getRateLimitRetryAfterSeconds(context.ttl),
  }),
});

// ── Auth + per-request DB context ──
// After auth resolves the user, bind a per-request AsyncLocalStorage scope to
// the user's slug so every `active()` call inside the route handler resolves
// to that user's SQLite connection. Two concurrent users can no longer clobber
// each other because there is no global "active user" — each request gets its
// own isolated context that flows through awaits automatically.
//
// CAREFUL: this hook is callback-style on purpose. AsyncLocalStorage's
// `enterWith` only mutates the current async resource; if we call it from an
// `async` hook, the store does NOT propagate to the route handler that runs
// after the hook resolves. The fix is to call `done()` from inside
// `dbContext.run(slug, ...)`, which makes Fastify's continuation chain
// (subsequent hooks + handler) inherit the ALS scope.
fastify.addHook('onRequest', (req, reply, done) => {
  if (!shouldRequireApiAuth(req.url)) {
    done();
    return;
  }

  (async () => {
    await requireAuth(req, reply);
    if (reply.sent) return null;
    const slug = (req as any).authUser?.slug;
    if (!slug) return null;
    await initDatabase(slug);
    // Register this slug as "active in this process" so background jobs
    // (the memory TTL purge) know they're allowed to operate on it.
    markUserActive(slug);
    return slug;
  })()
    .then((slug) => {
      if (slug && !reply.sent) {
        runDbContextSync(slug, () => done());
      } else {
        done();
      }
    })
    .catch((err) => done(err));
});

// ── Response Logging + Analytics HTTP Sampling ──
fastify.addHook('onResponse', async (req, reply) => {
  const duration = Math.round(reply.elapsedTime);
  logHttpResponse(req.method, req.url, reply.statusCode, duration);

  // Skip admin routes from analytics — they're called by us, not real users
  if (!req.url.startsWith('/admin/')) {
    const userId = (req as any).authUser?.id ?? null;
    recordHttp({
      method: req.method,
      path: req.url.split('?')[0],     // strip query string for cleaner aggregation
      status: reply.statusCode,
      duration_ms: duration,
      user_id: userId,
      request_id: req.id,
    });
  }
});

// Wire Fastify's error handler to the analytics errorTracker so that any
// thrown exception inside a route handler gets fingerprinted, deduped,
// written to the errors table, and (on first occurrence of a fingerprint)
// fires the Discord webhook. Without this hook, Fastify catches the error
// internally and we never see it in the dashboard or in alerts.
fastify.setErrorHandler((err, req, reply) => {
  const errMsg = err instanceof Error ? err.message : (typeof err === 'string' ? err : JSON.stringify(err));
  log.error(`Route handler error on ${req.method} ${req.url}: ${err instanceof Error ? err.stack || errMsg : errMsg}`);
  errorTracker.capture(err, {
    route: req.url.split('?')[0],
    user_id: (req as any).authUser?.id ?? null,
    request_id: req.id,
  });
  // Postgres unreachable → one consistent, classifiable 503 across every route
  // (login, signup, billing, channel writes) instead of a raw 500. The generic
  // copy never names the cause; the code lets the client tell a transient
  // outage apart from a real 401/403 and show a retry notice.
  if (!reply.sent && isDbConnectivityError(err)) {
    reply.code(503).send({ error: SERVICE_UNAVAILABLE_MESSAGE, code: SERVICE_UNAVAILABLE_CODE });
    return;
  }
  // Preserve Fastify's default error response shape so existing clients
  // (frontend, tests, etc.) keep getting the same JSON they expect.
  reply.send(err);
});

// Authoritative session probe for the client's AuthGuard. better-auth's
// /get-session can't tell "logged out" from "DB down" (both return 200 null),
// which would bounce a signed-in user to login during an outage. This computes
// the real verdict (session + DB health + token) so the client can keep the
// user in place and retry instead.
fastify.get('/api/session-state', async (req) => {
  const resolution = await resolveAuth(req);
  switch (resolution.kind) {
    case 'authenticated':
      return { status: 'authenticated', session: { user: resolution.user, session: resolution.session } };
    case 'degraded':
      return { status: 'authenticated', degraded: true };
    case 'unauthenticated':
      return { status: 'unauthenticated' };
    default:
      return { status: 'unavailable' };
  }
});

// better-auth swallows DB errors on its own routes and replies 200 with a
// mangled body. Short-circuit DB-dependent auth POSTs (sign-in/up, reset, etc.)
// with a clean 503 when Postgres is unreachable, so the client shows a proper
// "try again" message. sign-out/logout stay open — they should always succeed.
fastify.addHook('onRequest', async (req, reply) => {
  if (req.method !== 'POST' || !isAuthRoute(req.url)) return;
  if (/\/(sign-out|logout)\b/.test(req.url)) return;
  if (!(await isDbReachable())) {
    reply.code(503).send({ error: SERVICE_UNAVAILABLE_MESSAGE, code: SERVICE_UNAVAILABLE_CODE });
  }
});

registerRoutes(fastify);
registerAdminRoutes(fastify);

// ── Startup ──
ensureEncryptionKey();
ensureCruxRootDir();
loadMCPAuthConfigs();
// Reclaim ports held by zombie opencode children from a prior crashed run
// before any new session tries to allocate.
await sweepStaleOpencodePorts();
// Keep reconciling usedPorts vs live processes every minute — catches leaks
// that slipped past the explicit cleanup paths.
startPortReconciler();
await initAnalytics();
startAnalyticsMaintenance();
startAuthGc();
// Retry queue for the one-time purchase confirmation email (send-once, up to 3
// attempts). Immediate sends happen inline at purchase time; this catches any
// that failed their first attempt.
startPurchaseConfirmationWorker();

// Wire the logger to forward Errors to the analytics errorTracker. Every
// log.error('msg', err) call now automatically: (1) prints a one-liner to
// stdout, (2) writes the full stack to the analytics `errors` table with
// fingerprint dedup, (3) fires the Discord webhook on first occurrence.
// No call site changes needed — this turns every existing log.error in the
// codebase into a fully-tracked error.
setLoggerErrorHandler((err, ctx) => {
  errorTracker.capture(err, { route: ctx.tag });
});

// ── Shutdown ──

// A second uncaughtException / SIGINT during an in-flight shutdown would
// re-enter this function and race with itself — half the resources get
// cleaned up twice, the other half not at all. The flag collapses repeat
// calls into a no-op after the first wins.
let shuttingDown = false;
const gracefulShutdown = async (signal: string) => {
  if (shuttingDown) {
    log.warn(`gracefulShutdown already in progress (ignoring ${signal})`);
    return;
  }
  shuttingDown = true;
  log.startup(`Received ${signal}, shutting down...`);
  event.record('server.stopped', { signal });
  stopPortReconciler();
  stopMemoryMaintenance();
  stopAnalyticsMaintenance();
  stopAuthGc();
  stopPurchaseConfirmationWorker();
  await flushAnalyticsNow();
  await stopAllSessions();
  stopSSEHeartbeat();
  try { await shutdownAllAdapters(); } catch {}
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// EPIPE from a dead parent stdio pipe would otherwise cause log.error below
// to throw EPIPE again — runaway self-feeding loop. Exit silently on pipe loss.
const isBrokenPipe = (err: unknown): boolean => {
  // Check message/string form too — upstream loggers sometimes re-wrap the
  // Error and drop the `code` field, letting EPIPE through the net (this
  // caused a 221k-error crash loop on 2026-04-19).
  const e = err as { code?: string; message?: string } | string | null | undefined;
  const code = (typeof e === 'object' && e) ? e.code ?? '' : '';
  const msg  = (typeof e === 'object' && e) ? e.message ?? '' : (typeof e === 'string' ? e : '');
  return code === 'EPIPE'
      || code === 'ERR_STREAM_DESTROYED'
      || /\bEPIPE\b/.test(msg)
      || /broken pipe/i.test(msg);
};

process.on('uncaughtException', (err) => {
  if (isBrokenPipe(err)) { process.exit(0); return; }
  log.error('Uncaught Exception:', err.stack || err.message);
  errorTracker.capture(err, { route: 'uncaughtException' });
  gracefulShutdown('uncaughtException').catch(() => process.exit(1));
});
process.on('unhandledRejection', (reason) => {
  if (isBrokenPipe(reason)) return;
  const msg = reason instanceof Error ? reason.stack || reason.message : reason;
  log.error('Unhandled Rejection:', msg);
  errorTracker.capture(reason, { route: 'unhandledRejection' });
});

// SIGKILL cannot be intercepted — these handlers cover the remaining exit paths.
process.on('exit', (code) => {
  log.info(`Process exiting with code: ${code}`);
});
process.on('SIGHUP', () => {
  log.info('Received SIGHUP');
});
process.on('SIGUSR1', () => {
  log.info('Received SIGUSR1');
});
process.on('SIGUSR2', () => {
  log.info('Received SIGUSR2 (nodemon/tsx restart signal)');
});

// The hosted server is the real paywall. When Dodo is disabled the payment
// routes fail OPEN: they mark any caller paid for $0 (see checkout.ts and
// landingPurchase.ts). That is correct only for local dev, never for a
// deployed host, so refuse to boot rather than silently give Pro away.
const assertPaymentsSafeForHosted = (): void => {
  if (isDodoEnabled()) return;
  if (process.env.ALLOW_PAYMENT_STUB === 'true') {
    log.warn('Payments are STUBBED (ALLOW_PAYMENT_STUB=true): every checkout grants Pro for free. Local testing only.');
    return;
  }
  log.error(
    `Refusing to start: payments would be stubbed (NODE_ENV=${process.env.NODE_ENV ?? 'unset'}). ` +
      'Set NODE_ENV=production for a real deployment, or ALLOW_PAYMENT_STUB=true to intentionally run the free-unlock stub locally.',
  );
  process.exit(1);
};

// ── Start Server ──

const printStartupBanner = (): void => {
  log.startup('────────────────────────────────────');
  log.startup(' Crux Backend');
  log.startup(` Mode:      ${NODE_ENV}`);
  log.startup(` Log level: ${LOG_LEVEL}`);
  log.startup(` Version:   ${APP_VERSION}`);
  log.startup(` Port:      ${PORT}`);
  log.startup(` opencode:  ${getOpencodeVersion()}`);
  log.startup(` oc binary: ${OPENCODE_CMD}`);
  log.startup('────────────────────────────────────');
};

try {
  assertPaymentsSafeForHosted();
  // See server-local.ts for why we expose the listening port on env — same
  // rationale (in-process chrome-mcp cache needs in-process URL).
  process.env.CRUX_BACKEND_PORT = String(PORT);
  await fastify.listen({ port: PORT, host: '0.0.0.0' });
  startSSEHeartbeat();
  printStartupBanner();
  log.startup(`Running on http://localhost:${PORT}`);
  event.record('server.started', { mode: NODE_ENV, version: APP_VERSION, port: PORT });
  // Periodic background maintenance: TTL purge of the gist/embedding recall
  // memory, gated on the active-users registry.
  startMemoryMaintenance();

  // Reconnect channel adapters only on hosted — local mode never owns the
  // shared bot tokens. With CRUX_RUNTIME unset (legacy monolith dev), the
  // helper isHostedRuntime() returns true so behavior matches today.
  // Shared bots MUST start before per-user resurrection so the shared token
  // is claimed when the dedupe check runs.
  if (isHostedRuntime()) {
    startSharedChannelAdapters().then(() => reconnectPreviouslyConnectedAdapters());
  }
} catch (err) {
  log.error('Failed to start server:', err);
  process.exit(1);
}
