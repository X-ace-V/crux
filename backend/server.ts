// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { PORT, BROWSER_WS_PORT } from './config.js';
import { registerRoutes } from './routes/index.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDatabase } from './services/database.js';
import { browserService } from './services/browserControl.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fastify = Fastify({ logger: true });

await fastify.register(cors, { origin: '*' });

await fastify.register(multipart, {
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB max
  },
});

registerRoutes(fastify);

// Ensure data directory exists
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
  console.log('[SERVER] Created data directory');
}

// Initialize database
await initDatabase();

// Start browser control WebSocket server
browserService.start(BROWSER_WS_PORT);
console.log(`[SERVER] Browser control WebSocket server started on port ${BROWSER_WS_PORT}`);

// Auto-update connector status when browser extension connects/disconnects
import { markConnectorConnected, disconnectConnector } from './services/connectors.js';

browserService.on('connected', () => {
  markConnectorConnected('browser');
  console.log('[SERVER] Browser extension connected');
});

browserService.on('disconnected', () => {
  disconnectConnector('browser');
  console.log('[SERVER] Browser extension disconnected');
});

try {
  await fastify.listen({ port: PORT });
  console.log(`[SERVER] Running on http://localhost:${PORT}`);
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}