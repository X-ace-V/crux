// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { PORT, SANDBOX_PATH } from './config.js';
import { registerRoutes } from './routes/index.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDatabase } from './services/database.js';
import { startOpencodeServer, createClient, authenticate, createSession } from './services/opencode.js';
import { startEventListener } from './listeners/index.js';
import { state } from './state.js';
import { generateSandboxSystemPrompt } from './services/systemPrompt.js';
import { getAllProviderKeys } from './services/apiKeys.js';
import { getDefaultModelForProvider } from './config/modelConfig.js';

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

    createClient(serverUrl);

    // Authenticate all stored provider keys
    const storedKeys = getAllProviderKeys();

    // Fallback: if no stored keys, try GEMINI_API_KEY env var for backward compatibility
    if (storedKeys.length === 0 && process.env.GEMINI_API_KEY) {
      storedKeys.push({ id: 'google', apiKey: process.env.GEMINI_API_KEY });
      console.log('[SERVER] No stored keys, using GEMINI_API_KEY env var as fallback');
    }

    if (storedKeys.length === 0) {
      console.warn('[SERVER] No API keys configured - user must add keys via Settings > Models');
    }

    // Authenticate each provider (with retry for server startup)
    let firstAuthProvider: string | null = null;
    for (const { id, apiKey } of storedKeys) {
      try {
        await retryWithBackoff(async () => {
          await authenticate(id, apiKey);
        }, 10, 500);
        if (!firstAuthProvider) firstAuthProvider = id;
        console.log(`[SERVER] Authenticated provider: ${id}`);
      } catch (err) {
        console.error(`[SERVER] Failed to authenticate provider ${id}:`, err);
      }
    }

    // Determine default model for sandbox prompt
    const defaultProvider = firstAuthProvider || 'google';
    const defaultModel = getDefaultModelForProvider(defaultProvider) || 'gemini-2.5-flash';

    // Create sandbox session (with retry — server may still be starting)
    const session = await retryWithBackoff(async () => {
      return await createSession('Sandbox Session');
    }, 10, 500);
    console.log(`[SERVER] Sandbox session created: ${session.id}`);

    // Inject sandbox system prompt
    if (state.client) {
      const sandboxPrompt = generateSandboxSystemPrompt(defaultModel, defaultProvider);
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

try {
  await fastify.listen({ port: PORT });
  console.log(`[SERVER] Running on http://localhost:${PORT}`);
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}