// server-local.ts
// Entry point of the Crux backend. It runs on the user's machine, spawned by
// Electron (backend-spawner.js) or `npm run dev`. esbuild.local.cjs bundles it
// into dist-local/server.cjs.
//   - Auth hook is localRequestGuard + localTokenValidator (per-install token from Electron)
//   - Port from CRUX_BACKEND_PORT (Electron assigns 47561-47570 per install)

import { NODE_ENV, LOG_LEVEL, APP_VERSION, restrictUmask } from './config/env.js';
import './utils/silenceNoisyLogs.js'; // strip libsignal's per-message session-dump noise

import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { CRUX_DATA_DIR, OPENCODE_CMD, getOpencodeVersion } from './config.js';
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
import { ensureEncryptionKey, verifyEncryptionKeyCheck, KEY_MISMATCH_EXIT_CODE } from './lib/encryption.js';
import { guardLocalRequest, isAllowedCorsOrigin, LOCAL_SERVER_OPTIONS, localErrorHandler } from './auth/localRequestGuard.js';
import { createLogger } from './utils/logger.js';
import { GLOBAL_RATE_LIMIT, rateLimitKeyGenerator } from './middleware/rateLimit.js';
import { startSSEHeartbeat, stopSSEHeartbeat } from './services/sse.js';
import { startConfiguredChannels, stopAllChannels } from './channels/channelManager.js';

// Before anything writes: every file/dir the backend creates from here on is owner-only.
restrictUmask();

const log = createLogger('SERVER-LOCAL');
const httpLog = createLogger('HTTP');

const DEFAULT_LOCAL_PORT = 47561;
const MAX_UPLOAD_SIZE_BYTES = 30 * 1024 * 1024;
const RATE_LIMIT_FALLBACK_TTL_MS = 60000;

const fastify = Fastify(LOCAL_SERVER_OPTIONS);

const PORT = parseInt(process.env.CRUX_BACKEND_PORT || String(DEFAULT_LOCAL_PORT), 10);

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
// Everything imperative lives in main(): the local bundle ships as CJS,
// and CJS forbids top-level await. Body intentionally
// kept at original indentation to keep the diff reviewable.
const main = async (): Promise<void> => {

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
// Host allowlist + install-token / internal-secret check on the matched route
// (auth/localRequestGuard.ts). Everything is token-required unless exempted there.
fastify.addHook('onRequest', (req, reply, done) => {
  (async () => {
    if (!(await guardLocalRequest(req, reply, PORT))) return null;
    const authUser = (req as any).authUser as { slug?: string } | undefined;
    const slug = authUser?.slug;
    if (!slug) return null;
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
});

fastify.setErrorHandler(localErrorHandler);

fastify.get('/api/health', { config: { rateLimit: false } }, healthRoute);
registerLocalRoutes(fastify);

warmUpLiveAssist();

// ── Startup ──
// Electron passes ENCRYPTION_KEY via env (per-install key from safeStorage,
// desktop/electron/encryption-key.js); fail fast if it is missing.
ensureEncryptionKey();
ensureCruxRootDir();
try {
  verifyEncryptionKeyCheck(CRUX_DATA_DIR);
} catch (err) {
  if ((err as { code?: unknown }).code !== 'ENCRYPTION_KEY_MISMATCH') throw err;
  console.error(`Error: ${(err as Error).message}`);
  process.exit(KEY_MISMATCH_EXIT_CODE);
}
loadMCPAuthConfigs();
// Reclaim ports held by zombie opencode children from a prior crashed run
// before any new session tries to allocate.
await sweepStaleOpencodePorts();
// Keep reconciling usedPorts vs live processes every minute — catches leaks
// that slipped past the explicit cleanup paths.
startPortReconciler();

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
  stopPortReconciler();
  stopMemoryMaintenance();

  await stopAllChannels();
  await stopAllSessions();
  stopSSEHeartbeat();
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Electron closing the parent pipe makes every stdio write EPIPE. Logging
// EPIPE via log.error then writes to the same dead pipe, which throws EPIPE
// again, and the whole process becomes a self-feeding error loop. Short-circuit on EPIPE so we exit cleanly.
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
  gracefulShutdown('uncaughtException').catch(() => process.exit(1));
});
process.on('unhandledRejection', (reason) => {
  if (isBrokenPipe(reason)) return;
  log.error('Unhandled Rejection:', reason);
});

// ── Start Server ──
const printStartupBanner = (): void => {
  log.startup('────────────────────────────────────');
  log.startup(` Crux Backend`);
  log.startup(` Mode:      ${NODE_ENV}`);
  log.startup(` Log level: ${LOG_LEVEL}`);
  log.startup(` Version:   ${APP_VERSION}`);
  log.startup(` Port:      ${PORT}`);
  log.startup(` Data dir:  ${CRUX_DATA_DIR}`);
  // Electron always passes it; a standalone run (npm run dev) without it shares the app's real data.
  if (!process.env.CRUX_DATA_DIR) log.warn(`CRUX_DATA_DIR is not set: using the app's real data folder at ${CRUX_DATA_DIR}`);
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
  // Pre-register the mcp-chrome-bridge native messaging host on boot so the
  // first browser-extension chat doesn't pay the ~15s registration cost on
  // the cold path. Best-effort: a failure here only means the first prompt
  // does the registration lazily.
  void import('./services/mcp/chromeBridge.js')
    .then((m) => m.startChromeBridge())
    .catch((err) => log.warn('chrome-bridge pre-register failed:', err?.message || err));

  onUserActivated((username) => {
    // Drop any zero-message live-assist sessions left behind by a
    // previous crash or accidental toggle, so the search modal stays clean.
    void runWithUserDb(username, () => { cleanupEmptyLiveSessions(); })
      .catch((err) => log.warn('live-assist startup cleanup failed', err));
  });

  startMemoryMaintenance();
  // The user's own bots / mailbox, if configured. Never blocks boot.
  void startConfiguredChannels();
} catch (err) {
  log.error('Failed to start server:', err);
  process.exit(1);
}

}; // end main()

void main();
