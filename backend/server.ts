// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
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

import { TelegramService } from './channels/telegram/telegramService.js';
import { registerAdapter, getAdapter } from './channels/channelRouter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fastify = Fastify({ logger: true });

await fastify.register(cors, {
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
});

await fastify.register(multipart, {
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB max
  },
});

// ============================================
// Auth Middleware — gate all /api/ routes behind auth
// (except /api/auth/* which handles sign-up, sign-in, OAuth callbacks)
// ============================================
fastify.addHook('onRequest', async (req, reply) => {
  if (req.url.startsWith('/api/auth/')) return;       // Skip auth routes
  if (req.url.startsWith('/api/chrome-mcp')) return;  // Skip Chrome MCP proxy (OpenCode connects directly)

  if (!req.url.startsWith('/api/')) return;            // Skip non-API routes
  await requireAuth(req, reply);                      // Gate everything else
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
console.log(`[SERVER] Crux data directory: ${CRUX_DATA_DIR}`);

// Load built-in MCP configs from static registry + env vars
loadMCPAuthConfigs();

// Auto-start Chrome bridge if previously connected by any user
const chromeBridgeConnected = await isConnectorConnectedGlobal('chrome-browser');
if (chromeBridgeConnected) {
  startChromeBridge().catch(err => {
    console.warn('[SERVER] Chrome bridge auto-start failed:', err?.message);
  });
}

// Auto-start Telegram bot if token is configured
if (process.env.TELEGRAM_BOT_TOKEN) {
  try {
    const telegram = new TelegramService(process.env.TELEGRAM_BOT_TOKEN);
    registerAdapter(telegram);
    await telegram.initialize();
    console.log('[SERVER] Telegram bot adapter started');
  } catch (err) {
    console.warn('[SERVER] Telegram auto-start failed:', (err as Error)?.message);
  }
}

// ============================================
// Graceful Shutdown
// ============================================

const gracefulShutdown = async (signal: string) => {
  console.log(`[SERVER] Received ${signal}, shutting down...`);
  const activeIds = Array.from(globalState.sessions.keys());
  await markAllSessionsDirty(activeIds);
  await stopAllSessions();
  try { const tg = getAdapter('telegram'); if (tg) await tg.shutdown(); } catch {}
  try { await stopChromeBridge(); } catch {}
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  console.error('[SERVER] Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[SERVER] Unhandled Rejection:', reason);
});

// Diagnostic: log every exit, even signal kills (except SIGKILL)
process.on('exit', (code) => {
  console.log(`[SERVER] Process exiting with code: ${code}`);
});
process.on('SIGHUP', () => {
  console.log('[SERVER] Received SIGHUP');
});
process.on('SIGUSR1', () => {
  console.log('[SERVER] Received SIGUSR1');
});
process.on('SIGUSR2', () => {
  console.log('[SERVER] Received SIGUSR2 (nodemon/tsx restart signal)');
});

// ============================================
// Start Server
// ============================================

try {
  await fastify.listen({ port: PORT });
  console.log(`[SERVER] Running on http://localhost:${PORT}`);
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}
