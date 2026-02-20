// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { PORT, BROWSER_WS_PORT, SANDBOX_PATH } from './config.js';
import { registerRoutes } from './routes/index.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDatabase } from './services/database.js';
import { browserService } from './services/browserControl.js';
import { startOpencodeServer, createClient, authenticate, createSession } from './services/opencode.js';
import { startEventListener } from './listeners/index.js';
import { state } from './state.js';
import { generateSandboxSystemPrompt } from './services/systemPrompt.js';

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

// ============================================
// Auto-start OpenCode with Sandbox
// This ensures MCPs are always available
// ============================================

// Helper: Retry a function with exponential backoff
const retryWithBackoff = async <T>(
  fn: () => Promise<T>,
  maxRetries: number = 10,
  initialDelayMs: number = 500
): Promise<T> => {
  let lastError: Error | null = null;

  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err as Error;
      const delay = initialDelayMs * Math.pow(1.5, i);
      console.log(`[SERVER] Retry ${i + 1}/${maxRetries} in ${Math.round(delay)}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError || new Error('Max retries exceeded');
};

const startSandboxMode = async () => {
  try {
    // Ensure sandbox directory exists
    if (!fs.existsSync(SANDBOX_PATH)) {
      fs.mkdirSync(SANDBOX_PATH, { recursive: true });
      console.log('[SERVER] Created sandbox directory:', SANDBOX_PATH);
    }

    // Start OpenCode server with sandbox folder (sandbox mode = true)
    const serverUrl = await startOpencodeServer(SANDBOX_PATH, true);
    console.log(`[SERVER] OpenCode sandbox server spawned at ${serverUrl}`);

    // Create client and authenticate (with retry for server startup)
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error('[SERVER] GEMINI_API_KEY not set - sandbox mode will not work properly');
      return;
    }

    createClient(serverUrl);

    // Retry authentication until server is ready
    await retryWithBackoff(async () => {
      await authenticate('google', apiKey);
    }, 10, 500);

    // Create sandbox session
    const session = await createSession('Sandbox Session');
    console.log(`[SERVER] Sandbox session created: ${session.id}`);

    // Inject sandbox system prompt
    if (state.client) {
      const sandboxPrompt = generateSandboxSystemPrompt('gemini-2.5-flash', 'google');
      await state.client.session.prompt({
        path: { id: session.id },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: sandboxPrompt }],
        },
      });
      console.log('[SERVER] Sandbox system prompt injected');
    }

    // Set sandbox mode state
    state.isSandboxMode = true;
    state.currentFolderPath = null;

    // Start listening to events
    startEventListener();
    console.log('[SERVER] OpenCode sandbox mode active - MCPs available');
  } catch (error) {
    console.error('[SERVER] Failed to start sandbox mode:', error);
  }
};

await startSandboxMode();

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