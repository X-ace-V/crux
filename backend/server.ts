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
  LEGACY_DATA_DIR,
  DB_PATH,
  SANDBOXES_DIR,
} from './config.js';
import { registerRoutes } from './routes/index.js';
import { initDatabase } from './services/storage/database.js';
import crypto from 'crypto';
import { globalState } from './state.js';
import { generateSandboxSystemPrompt } from './services/session/systemPrompt.js';
import { getAllProviderKeys } from './services/storage/apiKeys.js';
import { warmUpWhisper } from './services/localWhisper.js';
import { getDynamicDefaults } from './config/modelConfig.js';
import { ensureCruxDataDir } from './services/storage/storage.js';
import { requireAuth } from './auth/authMiddleware.js';
import {
  createSession as smCreateSession,
  stopAllSessions,
} from './services/session/sessionManager.js';
import { startEventListener } from './listeners/index.js';
import { catchUpPendingSummaries, markAllSessionsDirty } from './services/ai/dailySummary.js';
import { getAllSessions } from './services/storage/database.js';
import { checkAndGeneratePersonalization } from './services/ai/personalization.js';
import { startChromeBridge, stopChromeBridge } from './services/mcp/chromeBridge.js';
import { isConnectorConnected } from './services/mcp/connectors.js';
import { startDeepResearch, stopDeepResearch } from './services/mcp/deepResearchProcess.js';
import { WhatsAppService } from './channels/whatsapp/whatsappService.js';
import { TelegramService } from './channels/telegram/telegramService.js';
import { loadTelegramConfig } from './channels/telegram/telegramConfig.js';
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
  if (req.url.startsWith('/api/deep-research/config')) return; // Skip deep-research config (server-to-server)
  if (!req.url.startsWith('/api/')) return;            // Skip non-API routes
  await requireAuth(req, reply);                      // Gate everything else
});

// Register routes
registerRoutes(fastify);

// Pre-load Whisper model in background (so first STT request is fast)
warmUpWhisper();

// ============================================
// Data Directory Setup + Migration
// ============================================

// Ensure Crux data directory and subdirectories exist
ensureCruxDataDir();
console.log(`[SERVER] Crux data directory: ${CRUX_DATA_DIR}`);

// One-time migration from old backend/data/ to CRUX_DATA_DIR
const migrateFromLegacyData = () => {
  // Only migrate if CRUX_DATA_DIR has no db.json but old data/ does
  if (fs.existsSync(DB_PATH)) {
    console.log('[MIGRATION] Crux data already exists, skipping migration');
    return;
  }

  if (!fs.existsSync(LEGACY_DATA_DIR)) {
    console.log('[MIGRATION] No legacy data/ directory found, nothing to migrate');
    return;
  }

  console.log(`[MIGRATION] Migrating data from ${LEGACY_DATA_DIR} to ${CRUX_DATA_DIR}...`);

  // Files to copy
  const filesToCopy = [
    'db.json',
    'models.json',
    'connectors.json',
    'custom-mcps.json',
    'custom-skills.json',
    'usage.json',
    'total-usage.json',
    'registered-projects.json',
  ];

  for (const fileName of filesToCopy) {
    const src = path.join(LEGACY_DATA_DIR, fileName);
    const dest = path.join(CRUX_DATA_DIR, fileName);
    if (fs.existsSync(src)) {
      try {
        fs.copyFileSync(src, dest);
        console.log(`[MIGRATION] Copied ${fileName}`);
      } catch (err) {
        console.error(`[MIGRATION] Failed to copy ${fileName}:`, err);
      }
    }
  }

  // Directories to copy recursively
  const dirsToCopy = ['skills-store', 'uploads'];
  for (const dirName of dirsToCopy) {
    const src = path.join(LEGACY_DATA_DIR, dirName);
    const dest = path.join(CRUX_DATA_DIR, dirName);
    if (fs.existsSync(src)) {
      try {
        copyDirRecursive(src, dest);
        console.log(`[MIGRATION] Copied ${dirName}/`);
      } catch (err) {
        console.error(`[MIGRATION] Failed to copy ${dirName}/:`, err);
      }
    }
  }

  console.log('[MIGRATION] Data migration complete. Old data/ directory preserved.');
};

const copyDirRecursive = (src: string, dest: string): void => {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
};

migrateFromLegacyData();

// Initialize database
await initDatabase();

// Catch up any sessions that were never summarized (e.g., after crash),
// then regenerate personalized profile if stale or missing
catchUpPendingSummaries()
  .then(() => checkAndGeneratePersonalization())
  .catch(err => console.error('[SERVER] Catch-up / personalization failed:', err));

// ============================================
// Orphan Sandbox Cleanup
// ============================================

const cleanupOrphanedSandboxes = async () => {
  if (!fs.existsSync(SANDBOXES_DIR)) return;
  try {
    const allSessions = await getAllSessions();
    // Build set of known sandbox folder paths (normalized for comparison)
    const knownPaths = new Set(
      allSessions
        .map(s => s.sandboxPath)
        .filter(Boolean)
        .map(p => path.resolve(p!))
    );
    const entries = fs.readdirSync(SANDBOXES_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.resolve(path.join(SANDBOXES_DIR, entry.name));
      if (knownPaths.has(fullPath)) continue;
      try {
        fs.rmSync(fullPath, { recursive: true, force: true });
        console.log(`[CLEANUP] Removed orphaned sandbox: ${entry.name}`);
      } catch (err) {
        console.warn(`[CLEANUP] Failed to remove orphaned sandbox ${entry.name}:`, err);
      }
    }
  } catch (err) {
    console.error('[CLEANUP] Orphan cleanup failed:', err);
  }
};

await cleanupOrphanedSandboxes();

// ============================================
// Auto-start Sandbox Session
// ============================================

const startSandboxMode = async () => {
  try {
    // Use a temporary boot ID — gets reassigned to a real session UUID on first chat
    const bootSessionId = `boot-${crypto.randomUUID()}`;

    // Create session via SessionManager (folder = sandboxes/{randomUUID}/)
    const sessionState = await smCreateSession({
      sessionId: bootSessionId,
      sandboxMode: true,
    });

    console.log(`[SERVER] Boot sandbox created: ${bootSessionId} → ${sessionState.sandboxPath}`);

    // Determine default model from configured keys
    const storedKeys = getAllProviderKeys();
    const { provider: firstProvider, model: defaultModel } = getDynamicDefaults(() => storedKeys);

    // Inject sandbox system prompt (only if a provider is configured)
    if (sessionState.client && sessionState.opencodeSession && firstProvider && defaultModel) {
      sessionState.currentProvider = firstProvider;
      sessionState.currentModel = defaultModel;
      const sandboxPrompt = generateSandboxSystemPrompt(defaultModel, firstProvider);
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: sandboxPrompt }],
        },
      });
      console.log('[SERVER] Sandbox system prompt injected');
    }

    // Set as active session
    globalState.activeSessionId = bootSessionId;

    // Start listening to events
    startEventListener(sessionState);
    console.log('[SERVER] OpenCode sandbox mode active');
  } catch (error) {
    console.error('[SERVER] Failed to start sandbox mode:', error);
  }
};

await startSandboxMode();

// Auto-start Chrome bridge if previously connected
if (isConnectorConnected('chrome-browser')) {
  startChromeBridge().catch(err => {
    console.warn('[SERVER] Chrome bridge auto-start failed:', err?.message);
  });
}

// Auto-start Deep Research MCP server
startDeepResearch().catch(err => {
  console.warn('[SERVER] Deep Research auto-start failed:', err?.message);
});

// Auto-start WhatsApp channel adapter if enabled
if (process.env.WHATSAPP_ENABLED === 'true') {
  try {
    const whatsapp = new WhatsAppService();
    registerAdapter(whatsapp);
    await whatsapp.initialize();
    console.log('[SERVER] WhatsApp channel adapter started');
  } catch (err) {
    console.warn('[SERVER] WhatsApp auto-start failed:', (err as Error)?.message);
  }
}

// Auto-start Telegram channel adapter if enabled (env var or saved config)
{
  const savedTgConfig = loadTelegramConfig();
  const tgToken = process.env.TELEGRAM_BOT_TOKEN || savedTgConfig.botToken;
  const tgEnabled = process.env.TELEGRAM_ENABLED === 'true' || !!savedTgConfig.botToken;
  if (tgEnabled && tgToken) {
    try {
      const telegram = new TelegramService(tgToken);
      registerAdapter(telegram);
      await telegram.initialize();
      console.log(`[SERVER] Telegram channel adapter started (@${telegram.getBotUsername()})`);
    } catch (err) {
      console.warn('[SERVER] Telegram auto-start failed:', (err as Error)?.message);
    }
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
  try { const wa = getAdapter('whatsapp'); if (wa) await wa.shutdown(); } catch {}
  try { const tg = getAdapter('telegram'); if (tg) await tg.shutdown(); } catch {}
  try { await stopChromeBridge(); } catch {}
  try { await stopDeepResearch(); } catch {}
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
