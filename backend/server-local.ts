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
//   - Auth hook is localTokenValidator (per-install token from Electron)
//   - Port from CRUX_BACKEND_PORT (Electron assigns 47561–47570 per install)
//
// This file is the LOCAL entry point only. Running `npm run dev` still uses
// server-hosted.ts (unchanged behavior). Production desktop installs spawn
// `dist-local/server.cjs` via backend-spawner.js (C7).

import { NODE_ENV, LOG_LEVEL, APP_VERSION } from './config/env.js';
import './utils/silenceNoisyLogs.js'; // strip libsignal's per-message session-dump noise

// Force runtime flag so routes/index.ts classifyRuntime() picks the right set
// even if Electron forgot to set the env var (belt + suspenders).
// NOTE: the cloud container also runs THIS entry with CRUX_RUNTIME=local —
// it IS a local backend, just headless on a Linux VPS. What differs is the
// DEVICE KIND (CRUX_DEVICE_KIND=cloud, set by the Docker image): no Chrome
// extension bridge, ENCRYPTION_KEY self-generated instead of Electron-
// injected, and its hosted relay token comes from cloud pairing. Everything else — SQLite, opencode sessions,
// channels bridge consumer, projects — is byte-for-byte the same code.
process.env.CRUX_RUNTIME = 'local';

// NOTE: the analytics forwarder is dynamically imported at the top of main()
// below — it must load AFTER the CRUX_RUNTIME assignment above and BEFORE the
// server starts recording events. Top-level await is not allowed here anymore:
// the local bundle is CJS so it can be compiled to V8 bytecode (bytenode).

import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { CRUX_DATA_DIR, isAllowedExtensionOrigin, OPENCODE_CMD, getOpencodeVersion } from './config.js';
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
import { startMemoryMaintenance, stopMemoryMaintenance } from './services/ai/memoryMaintenance.js';
import { loadMCPAuthConfigs } from './services/mcp/mcpAuth.js';
import { startLocalOauthDrain, stopLocalOauthDrain } from './services/mcp/localOauthDrain.js';
import { startChannelBridgeConsumer, stopChannelBridgeConsumer, sendOfflineBeacon } from './services/channels/bridgeConsumer.js';
import { isCloudDevice, getDeviceKind } from './config/deviceKind.js';
import { opsLog } from './utils/opsLog.js';
import { prepareCloudEnvironment, activateCloudDevice, deactivateCloudDevice } from './services/cloud/cloudBootstrap.js';
import { notifyApiKeysChanged } from './services/cloud/deviceSync.js';
import { setApiKeysChangedListener } from './services/storage/apiKeys.js';
import { setSubscriptionsChangedListener } from './services/storage/subscriptions.js';
import { registerAdapter } from './channels/channelRouter.js';
import { RemoteChannelAdapter } from './channels/remoteAdapter.js';
import { getBootstrapToken } from './auth/localTokenValidator.js';
import { HOSTED_URL } from './config/hostedUrl.js';
import { ensureEncryptionKey } from './lib/encryption.js';
import { event, errorTracker, recordHttp, flushAnalyticsNow } from './services/analytics/index.js';
import { validateLocalToken, attachLocalIdentity } from './auth/localTokenValidator.js';
import { createLogger, setLoggerErrorHandler } from './utils/logger.js';
import { GLOBAL_RATE_LIMIT, rateLimitKeyGenerator } from './middleware/rateLimit.js';
import { startSSEHeartbeat, stopSSEHeartbeat } from './services/sse.js';

const log = createLogger('SERVER-LOCAL');
const httpLog = createLogger('HTTP');

const DEFAULT_LOCAL_PORT = 47561;
const MAX_UPLOAD_SIZE_BYTES = 30 * 1024 * 1024;
const RATE_LIMIT_FALLBACK_TTL_MS = 60000;

const fastify = Fastify({ logger: false, trustProxy: true });

const PORT = parseInt(process.env.CRUX_BACKEND_PORT || String(DEFAULT_LOCAL_PORT), 10);

// ── Route Checks (mirrors server-hosted.ts but no admin/auth/oauth-callback paths) ──
const isApiRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/');
const isHealthRoute = (requestUrl: string): boolean => requestUrl === '/api/health' || requestUrl.startsWith('/api/health?');
const isInternalRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/internal/');
const isChromeMcpProxyRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/chrome-mcp');
const isRemoteMcpProxyRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/mcp-proxy');
// OAuth providers redirect the user's browser here, so no install token rides
// along; the handlers verify their own signed state / one-time nonce instead.
const OAUTH_CALLBACK_PATHS = ['/api/mcp/google/oauth/callback', '/api/mcp/opencode-oauth/local-callback'];
const isOAuthCallbackRoute = (requestUrl: string): boolean => {
  const pathOnly = requestUrl.split('?')[0];
  return OAUTH_CALLBACK_PATHS.includes(pathOnly);
};

const shouldRequireLocalAuth = (requestUrl: string): boolean => {
  if (!isApiRoute(requestUrl)) return false;
  if (isHealthRoute(requestUrl)) return false;
  if (isInternalRoute(requestUrl)) return false;       // localhost-only, opencode plugin subprocess
  if (isChromeMcpProxyRoute(requestUrl)) return false; // extension proxy, auth handled downstream
  if (isRemoteMcpProxyRoute(requestUrl)) return false; // opencode→remote MCP proxy, carries upstream Bearer, not the install token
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
  // MCP remote servers reject the optional GET SSE channel with 405; our proxy
  // forwards that verbatim. Expected, so keep it out of the access log.
  if (statusCode === 405 && requestMethod === 'GET' && requestUrl.startsWith('/api/mcp-proxy/')) return;
  // Strip the query string before logging: the install token can ride as `?token=`
  // on GET requests, and logging the raw URL would write bearer tokens to logs.
  const loggedPath = requestUrl.split('?')[0];
  const logLine = `${requestMethod} ${loggedPath} ${statusCode} ${elapsedMs}ms`;
  if (statusCode >= 500) httpLog.error(logLine);
  else if (statusCode >= 400) httpLog.warn(logLine);
  else httpLog.debug(logLine);
};

// ── Main ──
// Everything imperative lives in main(): the local bundle ships as CJS
// (bytenode-compiled), and CJS forbids top-level await. Body intentionally
// kept at original indentation to keep the diff reviewable.
const main = async (): Promise<void> => {

// Register the analytics forwarder BEFORE the server handles anything that
// calls event.record(). Dynamic import (not static) so it loads after the
// CRUX_RUNTIME assignment at module top-level.
await import('./services/analytics/forwarder.js');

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
    if (isOAuthCallbackRoute(req.url)) attachLocalIdentity(req);
    else await validateLocalToken(req, reply);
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
// The cloud container has no Electron — it generates the key once and
// persists it in the data volume (prepareCloudEnvironment) before the check.
if (isCloudDevice()) prepareCloudEnvironment();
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
// per-user SQLite mcp_connections table. Only the cloud-device path sets that
// token now; on desktop this stays idle (removed in T4).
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
// Local installation is single-user. Register the proxies under the LOCAL_OWNER sentinel so the bridge consumer can find
// them regardless of which cruxUserId the bridge envelope carries.
registerAdapter(new RemoteChannelAdapter({ channelType: 'discord',  ...remoteAdapterOpts }));
registerAdapter(new RemoteChannelAdapter({ channelType: 'telegram', ...remoteAdapterOpts }));
registerAdapter(new RemoteChannelAdapter({ channelType: 'whatsapp', ...remoteAdapterOpts }));
registerAdapter(new RemoteChannelAdapter({ channelType: 'email',    ...remoteAdapterOpts }));
startChannelBridgeConsumer();

// Desktop owns the API keys — any save/delete pushes an E2E-encrypted
// snapshot to the user's cloud device (no-op until they pair one). The cloud
// device is a receiver, never a sender, so it skips the listener entirely.
if (!isCloudDevice()) {
  setApiKeysChangedListener((username) => notifyApiKeysChanged(username));
  // Subscription connect/disconnect rides the same E2E config-sync push as keys.
  setSubscriptionsChangedListener((username) => notifyApiKeysChanged(username));
}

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
  // Tell hosted we're going offline BEFORE tearing anything down — the next
  // channel message then fails over to the user's other device instantly
  // instead of riding the ack timeout. Hard-capped at ~1.5s; never blocks
  // shutdown on a dead network.
  await sendOfflineBeacon();
  deactivateCloudDevice();
  stopPortReconciler();
  stopMemoryMaintenance();
  stopLocalOauthDrain();
  stopChannelBridgeConsumer();
  // Forwarder's onFlush dumps the in-memory buffer to the JSONL queue file
  // so nothing is lost between runs.
  await flushAnalyticsNow();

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
  log.startup(` Crux Backend (LOCAL / ${getDeviceKind().toUpperCase()})`);
  log.startup(` Mode:      ${NODE_ENV}`);
  log.startup(` Log level: ${LOG_LEVEL}`);
  log.startup(` Version:   ${APP_VERSION}`);
  log.startup(` Port:      ${PORT}`);
  log.startup(` Data dir:  ${CRUX_DATA_DIR}`);
  log.startup(` opencode:  ${getOpencodeVersion()}`);
  log.startup(` oc binary: ${OPENCODE_CMD}`);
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
  // Cloud container: the internal logger is console-based and stripped from
  // shipped bundles; this curated line (and its siblings in cloudBootstrap /
  // bridgeConsumer / deviceSync) is all a self-hosting user sees in
  // `docker logs` — server health only, no internals.
  opsLog(`cloud agent v${APP_VERSION} started`);
  event.record('server.started', { mode: NODE_ENV, version: APP_VERSION, port: PORT, runtime: 'local' });

  // Pre-register the mcp-chrome-bridge native messaging host on boot so the
  // first browser-extension chat doesn't pay the ~15s registration cost on
  // the cold path. Best-effort: a failure here only means the first prompt
  // does the registration lazily, same as before. Desktop-only: the cloud
  // container has no Chrome and no native-messaging host to register
  // (browser control stays a desktop feature for now).
  if (!isCloudDevice()) {
    void import('./services/mcp/chromeBridge.js')
      .then((m) => m.startChromeBridge())
      .catch((err) => log.warn('chrome-bridge pre-register failed:', err?.message || err));
  }

  // Cloud container: redeem the pairing code / restore the stored device
  // identity, then install the JWT as the bootstrap token — that single call
  // is what lights up the bridge consumer, OAuth drain and analytics forwarder.
  if (isCloudDevice()) {
    void activateCloudDevice().then((ok) => {
      if (ok) log.startup('Cloud device active - channels will route here when the desktop is offline');
    }).catch((err) => log.error('cloud device activation failed:', err?.message || err));
  }

  onUserActivated((username) => {
    // First-login per-user catch-up runs on demand in the hosted entry too;
    // same hook here so session summaries get drained without a boot scan.
    // Also: drop any zero-message live-assist sessions left behind by a
    // previous crash or accidental toggle, so the search modal stays clean.
    void runWithUserDb(username, () => { cleanupEmptyLiveSessions(); })
      .catch((err) => log.warn('live-assist startup cleanup failed', err));
  });

  startMemoryMaintenance();
} catch (err) {
  log.error('Failed to start server:', err);
  process.exit(1);
}

}; // end main()

void main();
