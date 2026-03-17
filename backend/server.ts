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

// Load MCP connector configs from Neon (decrypts secrets)
// Auto-seed if Neon table is empty but old env vars exist
import { prisma } from './lib/prisma.js';
import { encrypt } from './lib/encryption.js';
const configCount = await prisma.mcpConnectorConfig.count();
if (configCount === 0 && (process.env.GITHUB_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || process.env.NOTION_CLIENT_ID)) {
  console.log('[SERVER] MCP connector configs table is empty but OAuth env vars found — auto-seeding...');
  const seedConfigs = [
    { id: 'github', name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', authType: 'custom_oauth', clientIdEnv: 'GITHUB_CLIENT_ID', clientSecretEnv: 'GITHUB_CLIENT_SECRET', authorizationUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', scopes: '["repo","read:org","read:user"]' },
    { id: 'notion', name: 'Notion', url: 'https://mcp.notion.com/mcp', authType: 'opencode_oauth' },
    { id: 'context7', name: 'Context7', url: 'https://mcp.context7.com/mcp', authType: 'none' },
    { id: 'canva', name: 'Canva', url: 'https://mcp.canva.com/mcp', authType: 'opencode_oauth' },
    { id: 'excalidraw', name: 'Excalidraw', url: 'https://mcp.excalidraw.com/mcp', authType: 'none' },
    { id: 'stitch', name: 'Stitch', url: 'https://stitch.googleapis.com/mcp', authType: 'api_key' },
    { id: 'chrome-browser', name: 'Chrome Browser', url: 'http://127.0.0.1:3000/api/chrome-mcp', authType: 'none' },
    { id: 'remotion', name: 'Remotion Video', url: process.env.REMOTION_MCP_URL || 'https://still-feather-l5mwy.run.mcp-use.com/mcp', authType: 'none' },
    { id: 'framer', name: 'Framer', authType: 'mcp_url' },
    { id: 'gmail', name: 'Google Workspace', authType: 'custom_oauth', transportType: 'local', clientIdEnv: 'GOOGLE_CLIENT_ID', clientSecretEnv: 'GOOGLE_CLIENT_SECRET', authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', scopes: '["https://www.googleapis.com/auth/gmail.modify","https://www.googleapis.com/auth/gmail.send","https://www.googleapis.com/auth/calendar.events","https://www.googleapis.com/auth/spreadsheets","https://www.googleapis.com/auth/drive","https://www.googleapis.com/auth/presentations"]', extraAuthParams: '{"access_type":"offline","prompt":"consent","response_type":"code"}', tokenContentType: 'form', command: '["npx","tsx","google-workspace/index.ts"]' },
  ] as const;

  for (const cfg of seedConfigs) {
    const clientIdEnc = ('clientIdEnv' in cfg && cfg.clientIdEnv && process.env[cfg.clientIdEnv]) ? encrypt(process.env[cfg.clientIdEnv]!) : null;
    const clientSecretEnc = ('clientSecretEnv' in cfg && cfg.clientSecretEnv && process.env[cfg.clientSecretEnv]) ? encrypt(process.env[cfg.clientSecretEnv]!) : null;
    await prisma.mcpConnectorConfig.upsert({
      where: { id: cfg.id },
      create: { id: cfg.id, name: cfg.name, url: ('url' in cfg ? cfg.url : null) ?? null, authType: cfg.authType, transportType: ('transportType' in cfg ? cfg.transportType : 'remote') ?? 'remote', clientIdEnc, clientSecretEnc, authorizationUrl: ('authorizationUrl' in cfg ? cfg.authorizationUrl : null) ?? null, tokenUrl: ('tokenUrl' in cfg ? cfg.tokenUrl : null) ?? null, scopes: ('scopes' in cfg ? cfg.scopes : null) ?? null, extraAuthParams: ('extraAuthParams' in cfg ? cfg.extraAuthParams : null) ?? null, tokenContentType: ('tokenContentType' in cfg ? cfg.tokenContentType : null) ?? null, command: ('command' in cfg ? cfg.command : null) ?? null, isBuiltIn: true },
      update: {},
    });
  }
  console.log('[SERVER] Auto-seeded MCP connector configs. You can remove GITHUB_CLIENT_ID/SECRET, GOOGLE_CLIENT_ID/SECRET, NOTION_CLIENT_ID/SECRET from .env');
}

await loadMCPAuthConfigs();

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
