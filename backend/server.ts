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
import { globalState } from './state.js';
import { warmUpWhisper } from './services/localWhisper.js';
import { ensureCruxDataDir } from './services/storage/storage.js';
import { requireAuth } from './auth/authMiddleware.js';
import { stopAllSessions } from './services/session/sessionManager.js';
import { catchUpPendingSummaries, markAllSessionsDirty } from './services/ai/dailySummary.js';
import { getAllSessions } from './services/storage/database.js';
import { checkAndGeneratePersonalization } from './services/ai/personalization.js';
import { startChromeBridge, stopChromeBridge } from './services/mcp/chromeBridge.js';
import { isConnectorConnected } from './services/mcp/connectors.js';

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
    const knownIds = new Set(allSessions.map(s => s.id));
    const entries = fs.readdirSync(SANDBOXES_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (knownIds.has(entry.name)) continue;
      try {
        fs.rmSync(path.join(SANDBOXES_DIR, entry.name), { recursive: true, force: true });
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

// Auto-start Chrome bridge if previously connected
if (isConnectorConnected('chrome-browser')) {
  startChromeBridge().catch(err => {
    console.warn('[SERVER] Chrome bridge auto-start failed:', err?.message);
  });
}

// ============================================
// Graceful Shutdown
// ============================================

const gracefulShutdown = async (signal: string) => {
  console.log(`[SERVER] Received ${signal}, shutting down...`);
  const activeIds = Array.from(globalState.sessions.keys());
  await markAllSessionsDirty(activeIds);
  await stopAllSessions();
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
