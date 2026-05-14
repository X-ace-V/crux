// server-local.ts
// Entry point for the Electron-bundled backend. Strips out everything that
// requires Postgres, better-auth cookies, channel bot tokens, or the Neon
// analytics writer. The esbuild config (esbuild.local.cjs) enforces this at
// build time via a forbidden-imports plugin — if a refactor accidentally
// pulls Prisma or `@neondatabase/serverless` into the local graph, the build
// fails loudly instead of silently bloating the installer.
//
// Key differences from server-hosted.ts:
//   - No Prisma / better-auth / channel adapters
//   - No `initAnalytics` / maintenance loops (forwarder.ts posts to hosted)
//   - No admin routes
//   - Auth hook is localTokenValidator (JWT signature verify lands in C12)
//   - Port from CRUX_BACKEND_PORT (Electron assigns 47561–47570 per install)
//
// This file is the LOCAL entry point only. Running `npm run dev` still uses
// server-hosted.ts (unchanged behavior). Production desktop installs spawn
// `dist-local/server.cjs` via backend-spawner.js (C7).

import { NODE_ENV, LOG_LEVEL, APP_VERSION } from './config/env.js';

// Force runtime flag so routes/index.ts classifyRuntime() picks the right set
// even if Electron forgot to set the env var (belt + suspenders).
process.env.CRUX_RUNTIME = 'local';

// Register the analytics forwarder BEFORE anything else calls event.record().
// The forbidden-imports plugin verifies this doesn't transitively pull Neon.
await import('./services/analytics/forwarder.js');

import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { CRUX_DATA_DIR, isAllowedExtensionOrigin } from './config.js';
import { healthRoute } from './routes/health.js';
import { registerLocalRoutes } from './routes/local.js';
import { globalState } from './state.js';
import { warmUpLiveAssist } from './services/liveAssist/index.js';
import { cleanupEmptyLiveSessions } from './services/liveAssist/sessionStore.js';
import { runWithUserDb } from './services/storage/database.js';
import { ensureCruxRootDir } from './services/storage/storage.js';
import { initDatabase, runDbContextSync } from './services/storage/database.js';
import { markUserActive, onUserActivated } from './services/storage/activeUsers.js';
import { stopAllSessions, sweepStaleOpencodePorts, startPortReconciler, stopPortReconciler } from './services/session/sessionManager.js';
import { markAllSessionsDirty } from './services/ai/dailySummary.js';
import { startSummarySweeper, stopSummarySweeper } from './services/ai/summarySweeper.js';
import { loadMCPAuthConfigs } from './services/mcp/mcpAuth.js';
import { startLocalOauthDrain, stopLocalOauthDrain } from './services/mcp/localOauthDrain.js';
import { startChannelBridgeConsumer, stopChannelBridgeConsumer } from './services/channels/bridgeConsumer.js';
import { registerAdapter } from './channels/channelRouter.js';
import { RemoteChannelAdapter } from './channels/remoteAdapter.js';
import { getBootstrapToken } from './auth/localTokenValidator.js';
import { HOSTED_URL } from './config/hostedUrl.js';
import { ensureEncryptionKey } from './lib/encryption.js';
import { event, errorTracker, recordHttp, flushAnalyticsNow } from './services/analytics/index.js';
import { validateLocalToken } from './auth/localTokenValidator.js';
import { createLogger, setLoggerErrorHandler } from './utils/logger.js';
import { GLOBAL_RATE_LIMIT, rateLimitKeyGenerator } from './middleware/rateLimit.js';
import { startSSEHeartbeat, stopSSEHeartbeat } from './services/sse.js';

const log = createLogger('SERVER-LOCAL');
const httpLog = createLogger('HTTP');

const DEFAULT_LOCAL_PORT = 47561;
const MAX_UPLOAD_SIZE_BYTES = 30 * 1024 * 1024;
const RATE_LIMIT_FALLBACK_TTL_MS = 60000;

const fastify = Fastify({ logger: false });

const PORT = parseInt(process.env.CRUX_BACKEND_PORT || String(DEFAULT_LOCAL_PORT), 10);

// ── Route Checks (mirrors server-hosted.ts but no admin/auth/oauth-callback paths) ──
const isApiRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/');
const isHealthRoute = (requestUrl: string): boolean => requestUrl === '/api/health' || requestUrl.startsWith('/api/health?');
const isInternalRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/internal/');
const isChromeMcpProxyRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/chrome-mcp');

const shouldRequireLocalAuth = (requestUrl: string): boolean => {
  if (!isApiRoute(requestUrl)) return false;
  if (isHealthRoute(requestUrl)) return false;
  if (isInternalRoute(requestUrl)) return false;       // localhost-only, opencode plugin subprocess
  if (isChromeMcpProxyRoute(requestUrl)) return false; // extension proxy, auth handled downstream
  return true;
};

// Crux Pro gate — URLs that spawn opencode sessions or burn compute require
// User.paidAt to be set. The `paid` claim on the JWT is the source of truth;
// it's populated by the hosted backend at issue time (see issueLocalToken.ts)
// and refreshed by the frontend after a successful purchase. Keep this list
// narrow — listing sessions, viewing usage, editing settings etc. stay free
// so the Billing tab itself is reachable for unpaid users.
const PAID_GATED_PREFIXES: readonly string[] = [
  '/api/chat',            // send message / cancel
  '/api/start-session',   // create new working session
  '/api/init',            // bootstrap a session
];

const isPaidGatedUrl = (requestUrl: string): boolean => {
  // Also covers '/api/sessions/:id/resume' — that spins up opencode too.
  if (/^\/api\/sessions\/[^/]+\/resume(?:$|\?)/.test(requestUrl)) return true;
  return PAID_GATED_PREFIXES.some((prefix) => {
    return requestUrl === prefix || requestUrl.startsWith(`${prefix}?`) || requestUrl.startsWith(`${prefix}/`);
  });
};

const isAllowedCorsOrigin = (origin?: string): boolean => {
  // Local backend is localhost-only. Electron renderer is the main caller
  // (file:// origin, which browsers send as null or omit). Any localhost port
  // works in dev. Chrome extensions are pinned to the Crux extension ID via
  // ALLOWED_EXTENSION_IDS in config.ts — any other `chrome-extension://` is
  // some random extension trying to reach our local backend and gets denied.
  if (!origin) return true;
  if (origin.startsWith('chrome-extension://')) return isAllowedExtensionOrigin(origin);
  if (origin.startsWith('http://localhost:')) return true;
  if (origin.startsWith('http://127.0.0.1:')) return true;
  return false;
};

const getRateLimitRetryAfterSeconds = (ttlMs?: number): number => {
  return Math.ceil((ttlMs || RATE_LIMIT_FALLBACK_TTL_MS) / 1000);
};

const logHttpResponse = (requestMethod: string, requestUrl: string, statusCode: number, elapsedMs: number): void => {
  if (statusCode === 401 && requestUrl === '/api/events') return;
  // MCP clients probe the chrome-mcp endpoint with GET before falling back to POST;
  // the route returns 405 by design. Suppress so access logs aren't noisy with expected probes.
  if (statusCode === 405 && requestMethod === 'GET' && requestUrl === '/api/chrome-mcp') return;
  const logLine = `${requestMethod} ${requestUrl} ${statusCode} ${elapsedMs}ms`;
  if (statusCode >= 500) httpLog.error(logLine);
  else if (statusCode >= 400) httpLog.warn(logLine);
  else httpLog.debug(logLine);
};

// ── Plugins ──
await fastify.register(cors, {
  origin: (origin, cb) => {
    if (isAllowedCorsOrigin(origin)) cb(null, true);
    else cb(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
});

await fastify.register(multipart, {
  limits: { fileSize: MAX_UPLOAD_SIZE_BYTES },
});

// WebSocket plugin must be registered BEFORE listen(); route handlers with
// { websocket: true } attach into the upgrade pipeline this plugin installs.
await fastify.register(import('@fastify/websocket'));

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
fastify.addHook('onRequest', (req, reply, done) => {
  if (!shouldRequireLocalAuth(req.url)) {
    done();
    return;
  }

  (async () => {
    await validateLocalToken(req, reply);
    if (reply.sent) return null;
    const authUser = (req as any).authUser as { slug?: string; paid?: boolean } | undefined;
    const slug = authUser?.slug;
    if (!slug) return null;
    // Crux Pro gate — runs after auth so authUser.paid is populated. Unpaid
    // users get 402 with a recognisable error code the frontend uses to show
    // the "Upgrade to Crux Pro" toast + nav to /settings/billing.
    if (isPaidGatedUrl(req.url) && authUser?.paid !== true) {
      reply.code(402).send({
        error: 'PAYMENT_REQUIRED',
        message: 'Upgrade to Crux Pro to use this feature',
      });
      return null;
    }
    await initDatabase(slug);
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

fastify.addHook('onResponse', async (req, reply) => {
  const duration = Math.round(reply.elapsedTime);
  logHttpResponse(req.method, req.url, reply.statusCode, duration);
  const userId = (req as any).authUser?.id ?? null;
  recordHttp({
    method: req.method,
    path: req.url.split('?')[0],
    status: reply.statusCode,
    duration_ms: duration,
    user_id: userId,
    request_id: req.id,
  });
});

fastify.setErrorHandler((err, req, reply) => {
  const errMsg = err instanceof Error ? err.message : (typeof err === 'string' ? err : JSON.stringify(err));
  log.error(`Route handler error on ${req.method} ${req.url}: ${errMsg}`, err);
  errorTracker.capture(err, {
    route: req.url.split('?')[0],
    user_id: (req as any).authUser?.id ?? null,
    request_id: req.id,
  });
  reply.send(err);
});

fastify.get('/api/health', { config: { rateLimit: false } }, healthRoute);
registerLocalRoutes(fastify);

warmUpLiveAssist();

// ── Startup ──
// Electron passes ENCRYPTION_KEY via env (per-install key from safeStorage —
// see frontend/electron/encryption-key.js in C17). ensureEncryptionKey still
// requires it to be present in the environment; fail fast if not.
ensureEncryptionKey();
ensureCruxRootDir();
loadMCPAuthConfigs();
// Reclaim ports held by zombie opencode children from a prior crashed run
// before any new session tries to allocate.
await sweepStaleOpencodePorts();
// Keep reconciling usedPorts vs live processes every minute — catches leaks
// that slipped past the explicit cleanup paths.
startPortReconciler();

// Subscribes to bootstrap-token changes and opens an SSE long-poll to
// hosted /api/mcp/oauth/drain whenever a token is installed. Each
// delivered token is encrypted with ENCRYPTION_KEY and written to the
// per-user SQLite mcp_connections table. No-op until a JWT is set via
// /api/internal/set-token (or CRUX_INITIAL_JWT at spawn).
startLocalOauthDrain();

// ── Channels bridge consumer + remote adapters ──
// Inbound DMs from Discord/Telegram/WhatsApp arrive on hosted (the bot
// adapters have to live there for 24/7 gateway connections), are validated
// against the Postgres channelLink table, and pushed onto a per-user
// bridge queue. The consumer here long-polls SSE on hosted to receive
// each event and dispatches it into the local channel pipeline.
//
// Replies (sendTextMessage / sendTypingIndicator / etc.) flow back via
// the RemoteChannelAdapter — one per channelType — which POSTs to
// /api/channels/bridge/reply on hosted and lets the real bot adapter
// dispatch over the gateway.
const remoteAdapterOpts = {
  hostedBaseUrl: HOSTED_URL,
  getBearerToken: () => getBootstrapToken(),
};
// Local installation is single-user; we don't know the logged-in user's id
// at boot time (token may arrive later via /api/internal/set-token). Register
// the proxies under the LOCAL_OWNER sentinel so the bridge consumer can find
// them regardless of which cruxUserId the bridge envelope carries.
registerAdapter(new RemoteChannelAdapter({ channelType: 'discord',  ...remoteAdapterOpts }));
registerAdapter(new RemoteChannelAdapter({ channelType: 'telegram', ...remoteAdapterOpts }));
registerAdapter(new RemoteChannelAdapter({ channelType: 'whatsapp', ...remoteAdapterOpts }));
startChannelBridgeConsumer();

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
  stopSummarySweeper();
  stopLocalOauthDrain();
  stopChannelBridgeConsumer();
  // Forwarder's onFlush dumps the in-memory buffer to the JSONL queue file
  // so nothing is lost between runs.
  await flushAnalyticsNow();

  // markAllSessionsDirty touches the per-user SQLite, which requires a
  // runWithUserDb scope — shutdown runs outside any request context, so we
  // group sessions by their owner and wrap each group in its own scope.
  // Unadopted boot sessions (username === null) are skipped: they have no
  // persisted rows to mark.
  const sessionIdsByUser = new Map<string, string[]>();
  for (const [sessionId, state] of globalState.sessions) {
    if (!state.username) continue;
    const list = sessionIdsByUser.get(state.username);
    if (list) list.push(sessionId);
    else sessionIdsByUser.set(state.username, [sessionId]);
  }
  for (const [username, sessionIds] of sessionIdsByUser) {
    try {
      await runWithUserDb(username, () => markAllSessionsDirty(sessionIds));
    } catch (err) {
      log.warn(`markAllSessionsDirty failed for ${username}: ${(err as Error)?.message || err}`);
    }
  }

  await stopAllSessions();
  stopSSEHeartbeat();
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Electron closing the parent pipe makes every stdio write EPIPE. Logging
// EPIPE via log.error then writes to the same dead pipe, which throws EPIPE
// again, and the whole process becomes a self-feeding error loop capped only
// by the analytics dedupe. Short-circuit on EPIPE so we exit cleanly.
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
  log.error('Uncaught Exception:', err);
  errorTracker.capture(err, { route: 'uncaughtException' });
  gracefulShutdown('uncaughtException').catch(() => process.exit(1));
});
process.on('unhandledRejection', (reason) => {
  if (isBrokenPipe(reason)) return;
  log.error('Unhandled Rejection:', reason);
  errorTracker.capture(reason, { route: 'unhandledRejection' });
});

// ── Start Server ──
const printStartupBanner = (): void => {
  log.startup('────────────────────────────────────');
  log.startup(' Crux Backend (LOCAL)');
  log.startup(` Mode:      ${NODE_ENV}`);
  log.startup(` Log level: ${LOG_LEVEL}`);
  log.startup(` Version:   ${APP_VERSION}`);
  log.startup(` Port:      ${PORT}`);
  log.startup(` Data dir:  ${CRUX_DATA_DIR}`);
  log.startup('────────────────────────────────────');
};

try {
  // Make the chosen port visible to in-process consumers (e.g. the extension
  // session manager's chrome-mcp URL builder) — the in-memory screenshot
  // cache lives per-process, so anything that calls back into us MUST hit
  // this same port.
  process.env.CRUX_BACKEND_PORT = String(PORT);
  await fastify.listen({ port: PORT, host: '127.0.0.1' });
  startSSEHeartbeat();
  printStartupBanner();
  log.startup(`Running on http://127.0.0.1:${PORT}`);
  event.record('server.started', { mode: NODE_ENV, version: APP_VERSION, port: PORT, runtime: 'local' });

  // Pre-register the mcp-chrome-bridge native messaging host on boot so the
  // first browser-extension chat doesn't pay the ~15s registration cost on
  // the cold path. Best-effort: a failure here only means the first prompt
  // does the registration lazily, same as before.
  void import('./services/mcp/chromeBridge.js')
    .then((m) => m.startChromeBridge())
    .catch((err) => log.warn('chrome-bridge pre-register failed:', err?.message || err));

  onUserActivated((username) => {
    // First-login per-user catch-up runs on demand in the hosted entry too;
    // same hook here so session summaries get drained without a boot scan.
    // Also: drop any zero-message live-assist sessions left behind by a
    // previous crash or accidental toggle, so the search modal stays clean.
    void runWithUserDb(username, () => { cleanupEmptyLiveSessions(); })
      .catch((err) => log.warn('live-assist startup cleanup failed', err));
  });

  startSummarySweeper();
} catch (err) {
  log.error('Failed to start server:', err);
  process.exit(1);
}
