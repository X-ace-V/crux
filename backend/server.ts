// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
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
import { startChromeBridge, stopChromeBridge } from './services/mcp/chromeBridge.js';
import { isConnectorConnectedGlobal } from './services/mcp/connectors.js';
import { loadMCPAuthConfigs } from './services/mcp/mcpAuth.js';
import { ensureEncryptionKey } from './lib/encryption.js';
import { createLogger } from './utils/logger.js';
import { GLOBAL_RATE_LIMIT, rateLimitKeyGenerator } from './middleware/rateLimit.js';

import { startSSEHeartbeat, stopSSEHeartbeat } from './services/sse.js';
import { TelegramService } from './channels/telegram/telegramService.js';
import { DiscordService } from './channels/discord/discordService.js';
import { registerAdapter, getAdapter } from './channels/channelRouter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const log = createLogger('SERVER');
const httpLog = createLogger('HTTP');

const fastify = Fastify({ logger: false });

await fastify.register(cors, {
  origin: (origin, cb) => {
    const allowed = process.env.CORS_ORIGIN || 'http://localhost:5173';
    // Allow: configured origin, chrome extensions (browser extension sidepanel), and no-origin (server-to-server)
    if (!origin || origin === allowed || origin.startsWith('chrome-extension://')) {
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
    fileSize: 10 * 1024 * 1024, // 10MB max
  },
});

// ============================================
// Rate Limiting — global DDoS protection + per-route overrides
// ============================================
await fastify.register(rateLimit, {
  max: GLOBAL_RATE_LIMIT.max,
  timeWindow: GLOBAL_RATE_LIMIT.timeWindow,
  keyGenerator: rateLimitKeyGenerator,
  allowList: [],
  errorResponseBuilder: (_req, context) => ({
    statusCode: 429,
    error: 'Too Many Requests',
    message: `Rate limit exceeded — try again in ${Math.ceil((context.ttl || 60000) / 1000)}s`,
    retryAfter: Math.ceil((context.ttl || 60000) / 1000),
  }),
});

// ============================================
// Auth Middleware — gate all /api/ routes behind auth
// (except /api/auth/* which handles sign-up, sign-in, OAuth callbacks)
// ============================================
fastify.addHook('onRequest', async (req, reply) => {
  if (req.url.startsWith('/api/auth/')) return;       // Skip auth routes
  if (req.url.startsWith('/api/chrome-mcp')) return;  // Skip Chrome MCP proxy (OpenCode connects directly)
  if (req.url.startsWith('/api/mcp/oauth/callback') || req.url.startsWith('/api/mcp/opencode-oauth/callback')) return; // OAuth callbacks carry userId in state/pendingFlow

  if (!req.url.startsWith('/api/')) return;            // Skip non-API routes
  await requireAuth(req, reply);                      // Gate everything else
});

// Request/response logging (replaces Fastify's pino JSON output)
fastify.addHook('onResponse', async (req, reply) => {
  const status = reply.statusCode;
  const ms = Math.round(reply.elapsedTime);
  if (status >= 500) {
    httpLog.error(`${req.method} ${req.url} ${status} ${ms}ms`);
  } else if (status >= 400) {
    httpLog.warn(`${req.method} ${req.url} ${status} ${ms}ms`);
  } else {
    httpLog.info(`${req.method} ${req.url} ${status} ${ms}ms`);
  }
});

// Register routes
registerRoutes(fastify);

// Pre-load Whisper model in background (so first STT request is fast)
warmUpWhisper();

// ============================================
// Startup — minimal setup (no user data until auth)
// ============================================

// Initialize encryption key (auto-generates if missing)
ensureEncryptionKey();

// Ensure only the root Crux directory exists (no subdirs — those are per-user)
ensureCruxRootDir();
log.info(`Crux data directory: ${CRUX_DATA_DIR}`);

// Load built-in MCP configs from static registry + env vars
loadMCPAuthConfigs();

// Auto-start Chrome bridge if previously connected by any user
const chromeBridgeConnected = await isConnectorConnectedGlobal('chrome-browser');
if (chromeBridgeConnected) {
  startChromeBridge().catch(err => {
    log.warn('Chrome bridge auto-start failed:', err?.message);
  });
}

// Auto-start Telegram bot if token is configured
if (process.env.TELEGRAM_BOT_TOKEN) {
  try {
    const telegram = new TelegramService(process.env.TELEGRAM_BOT_TOKEN);
    registerAdapter(telegram);
    await telegram.initialize();
    log.info('Telegram bot adapter started');
  } catch (err) {
    log.warn('Telegram auto-start failed:', (err as Error)?.message);
  }
}

// Auto-start Discord bot if token is configured
if (process.env.DISCORD_BOT_TOKEN) {
  try {
    const discord = new DiscordService(process.env.DISCORD_BOT_TOKEN);
    registerAdapter(discord);
    await discord.initialize();
    log.info('Discord bot adapter started');
  } catch (err) {
    log.warn('Discord auto-start failed:', (err as Error)?.message);
  }
}

// ============================================
// Graceful Shutdown
// ============================================

const gracefulShutdown = async (signal: string) => {
  log.info(`Received ${signal}, shutting down...`);
  const activeIds = Array.from(globalState.sessions.keys());
  await markAllSessionsDirty(activeIds);
  await stopAllSessions();
  stopSSEHeartbeat();
  try { const tg = getAdapter('telegram'); if (tg) await tg.shutdown(); } catch {}
  try { const dc = getAdapter('discord'); if (dc) await dc.shutdown(); } catch {}
  try { await stopChromeBridge(); } catch {}
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  log.error('Uncaught Exception:', err);
  // Attempt cleanup before crashing
  gracefulShutdown('uncaughtException').catch(() => process.exit(1));
});
process.on('unhandledRejection', (reason) => {
  log.error('Unhandled Rejection:', reason);
});

// Diagnostic: log every exit, even signal kills (except SIGKILL)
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

// ============================================
// Start Server
// ============================================

try {
  await fastify.listen({ port: PORT });
  startSSEHeartbeat();
  log.info(`Running on http://localhost:${PORT}`);

  // Background: catch up pending summaries + profiles (runs after server is fully ready)
  // Delayed so it never interferes with first user request or channel message
  setTimeout(async () => {
    try {
      // Find all user directories and init DB + catch-up for each
      const entries = fs.readdirSync(CRUX_DATA_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dbPath = path.join(CRUX_DATA_DIR, entry.name, 'crux.db');
        if (!fs.existsSync(dbPath)) continue;

        const { initDatabase } = await import('./services/storage/database.js');
        await initDatabase(entry.name);
        const { catchUpPendingSummaries } = await import('./services/ai/dailySummary.js');
        await catchUpPendingSummaries();
        log.info(`Background catch-up complete for user: ${entry.name}`);
      }
    } catch (err) {
      log.error('Background catch-up failed:', err);
    }
  }, 10000);
} catch (err) {
  log.error('Failed to start server:', err);
  process.exit(1);
}
