// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fs from 'fs';
import path from 'path';
import {
  PORT,
  CRUX_DATA_DIR,
} from './config.js';
import { registerRoutes } from './routes/index.js';
import { globalState } from './state.js';
import { warmUpWhisper } from './services/localWhisper.js';
import { ensureCruxRootDir } from './services/storage/storage.js';
import { requireAuth } from './auth/authMiddleware.js';
import {
  stopAllSessions,
} from './services/session/sessionManager.js';
import { markAllSessionsDirty } from './services/ai/dailySummary.js';
import { loadMCPAuthConfigs } from './services/mcp/mcpAuth.js';
import { ensureEncryptionKey } from './lib/encryption.js';
import { createLogger } from './utils/logger.js';
import { GLOBAL_RATE_LIMIT, rateLimitKeyGenerator } from './middleware/rateLimit.js';

import { startSSEHeartbeat, stopSSEHeartbeat } from './services/sse.js';
import { TelegramService } from './channels/telegram/telegramService.js';
import { DiscordService } from './channels/discord/discordService.js';
import { registerAdapter, getAdapter } from './channels/channelRouter.js';

const log = createLogger('SERVER');
const httpLog = createLogger('HTTP');

const fastify = Fastify({ logger: false });

// ── Limits ──
const DEFAULT_CORS_ORIGIN = 'http://localhost:5173';
const MAX_UPLOAD_SIZE_BYTES = 30 * 1024 * 1024;
const RATE_LIMIT_FALLBACK_TTL_MS = 60000;
const BACKGROUND_CATCH_UP_DELAY_MS = 10000;
const USER_DATABASE_FILENAME = 'crux.db';

// ── Route Checks ──
const isApiRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/');
const isAuthRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/auth/');
const isChromeMcpProxyRoute = (requestUrl: string): boolean => requestUrl.startsWith('/api/chrome-mcp');

const isMcpOauthCallbackRoute = (requestUrl: string): boolean => {
  return requestUrl.startsWith('/api/mcp/oauth/callback')
    || requestUrl.startsWith('/api/mcp/opencode-oauth/callback');
};

const shouldRequireApiAuth = (requestUrl: string): boolean => {
  if (!isApiRoute(requestUrl)) return false;
  if (isAuthRoute(requestUrl)) return false;
  if (isChromeMcpProxyRoute(requestUrl)) return false;
  if (isMcpOauthCallbackRoute(requestUrl)) return false;
  return true;
};

// ── Helpers ──
const isAllowedCorsOrigin = (origin?: string): boolean => {
  const configuredOrigin = process.env.CORS_ORIGIN || DEFAULT_CORS_ORIGIN;
  return !origin || origin === configuredOrigin || origin.startsWith('chrome-extension://');
};

const getRateLimitRetryAfterSeconds = (ttlMs?: number): number => {
  return Math.ceil((ttlMs || RATE_LIMIT_FALLBACK_TTL_MS) / 1000);
};

const logHttpResponse = (requestMethod: string, requestUrl: string, statusCode: number, elapsedMs: number): void => {
  const logLine = `${requestMethod} ${requestUrl} ${statusCode} ${elapsedMs}ms`;
  if (statusCode >= 500) {
    httpLog.error(logLine);
  } else if (statusCode >= 400) {
    httpLog.warn(logLine);
  } else {
    httpLog.info(logLine);
  }
};

const startTelegramAdapterIfConfigured = async (): Promise<void> => {
  const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!telegramBotToken) return;

  try {
    const telegramService = new TelegramService(telegramBotToken);
    await telegramService.initialize();
    registerAdapter(telegramService);
    log.info('Telegram bot adapter started');
  } catch (err) {
    log.warn('Telegram auto-start failed:', (err as Error)?.message);
  }
};

const startDiscordAdapterIfConfigured = async (): Promise<void> => {
  const discordBotToken = process.env.DISCORD_BOT_TOKEN;
  if (!discordBotToken) return;

  try {
    const discordService = new DiscordService(discordBotToken);
    await discordService.initialize();
    registerAdapter(discordService);
    log.info('Discord bot adapter started');
  } catch (err) {
    log.warn('Discord auto-start failed:', (err as Error)?.message);
  }
};

const shutdownRegisteredAdapter = async (adapterName: 'telegram' | 'discord'): Promise<void> => {
  const adapter = getAdapter(adapterName);
  if (!adapter) return;
  await adapter.shutdown();
};

const runBackgroundUserCatchUp = async (): Promise<void> => {
  const userDirectories = fs.readdirSync(CRUX_DATA_DIR, { withFileTypes: true });
  const { initDatabase, closeDatabase } = await import('./services/storage/database.js');
  const { catchUpPendingSummaries } = await import('./services/ai/dailySummary.js');

  for (const userDirectory of userDirectories) {
    if (!userDirectory.isDirectory()) continue;

    const userDatabasePath = path.join(CRUX_DATA_DIR, userDirectory.name, USER_DATABASE_FILENAME);
    if (!fs.existsSync(userDatabasePath)) continue;

    await initDatabase(userDirectory.name);
    await catchUpPendingSummaries();
    // Close the connection after catch-up to avoid holding resources for inactive users
    closeDatabase(userDirectory.name);
    log.info(`Background catch-up complete for user: ${userDirectory.name}`);
  }
};

const scheduleBackgroundUserCatchUp = (): void => {
  setTimeout(async () => {
    try {
      await runBackgroundUserCatchUp();
    } catch (err) {
      log.error('Background catch-up failed:', err);
    }
  }, BACKGROUND_CATCH_UP_DELAY_MS);
};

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
    message: `Rate limit exceeded — try again in ${getRateLimitRetryAfterSeconds(context.ttl)}s`,
    retryAfter: getRateLimitRetryAfterSeconds(context.ttl),
  }),
});

// ── Auth ──
fastify.addHook('onRequest', async (req, reply) => {
  if (!shouldRequireApiAuth(req.url)) return;
  await requireAuth(req, reply);
});

// ── Response Logging ──
fastify.addHook('onResponse', async (req, reply) => {
  logHttpResponse(req.method, req.url, reply.statusCode, Math.round(reply.elapsedTime));
});

registerRoutes(fastify);

warmUpWhisper();

// ── Startup ──
ensureEncryptionKey();
ensureCruxRootDir();
log.info(`Crux data directory: ${CRUX_DATA_DIR}`);
loadMCPAuthConfigs();

// ── Shutdown ──

const gracefulShutdown = async (signal: string) => {
  log.info(`Received ${signal}, shutting down...`);
  const activeSessionIds = Array.from(globalState.sessions.keys());
  await markAllSessionsDirty(activeSessionIds);
  await stopAllSessions();
  stopSSEHeartbeat();
  try { await shutdownRegisteredAdapter('telegram'); } catch {}
  try { await shutdownRegisteredAdapter('discord'); } catch {}
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  log.error('Uncaught Exception:', err);
  gracefulShutdown('uncaughtException').catch(() => process.exit(1));
});
process.on('unhandledRejection', (reason) => {
  log.error('Unhandled Rejection:', reason);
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

// ── Start Server ──

try {
  await fastify.listen({ port: PORT });
  startSSEHeartbeat();
  log.info(`Running on http://localhost:${PORT}`);
  scheduleBackgroundUserCatchUp();

  // Channel adapters initialize in the background — server is already accepting
  // requests, so slow/failing bot connections don't block startup
  startTelegramAdapterIfConfigured();
  startDiscordAdapterIfConfigured();
} catch (err) {
  log.error('Failed to start server:', err);
  process.exit(1);
}
