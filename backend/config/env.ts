// config/env.ts
// Environment loader & resolver. MUST be imported first by server.ts (before any other
// module reads process.env), because it's responsible for:
//
//   1. Loading the right .env file based on NODE_ENV (.env.development | .env.production)
//      with .env as a fallback for keys not specified in the env-specific file
//   2. Defaulting LOG_LEVEL to 'info' (curated lifecycle signal — same in dev and prod).
//      Set LOG_LEVEL=debug explicitly when you want the deep firehose:
//        cross-env LOG_LEVEL=debug npm run dev
//   3. Validating that required secrets (e.g. BETTER_AUTH_SECRET) are present so the
//      server fails loud and early instead of crashing async during route init.
//
// Usage:
//   import './config/env.js';                       // side-effect import (server.ts)
//   import { NODE_ENV, isDev, isProd } from './config/env.js';

import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

// ── 1. Resolve NODE_ENV ──
// NODE_ENV must come from the runtime environment (set by package.json scripts via
// cross-env, or by the hosting platform), NOT from a .env file — because we use it
// to decide which .env file to load.
const rawNodeEnv = (process.env.NODE_ENV || 'development').toLowerCase();
export const NODE_ENV: 'development' | 'production' | 'test' =
  rawNodeEnv === 'production' ? 'production'
  : rawNodeEnv === 'test'     ? 'test'
  :                              'development';

export const isProd = NODE_ENV === 'production';
export const isDev  = NODE_ENV === 'development';
export const isTest = NODE_ENV === 'test';

// ── 2. Load .env files (env-specific first, then .env as fallback) ──
// dotenv does not override existing process.env vars by default — so the order
// here means env-specific values win, .env fills in any keys that aren't set.
const cwd = process.cwd();
const envSpecificPath = path.resolve(cwd, `.env.${NODE_ENV}`);
const defaultEnvPath  = path.resolve(cwd, '.env');

if (fs.existsSync(envSpecificPath)) {
  dotenv.config({ path: envSpecificPath });
}
if (fs.existsSync(defaultEnvPath)) {
  dotenv.config({ path: defaultEnvPath });
}

// ── 3. Resolve LOG_LEVEL ──
// Default to 'info' in every mode — same clean lifecycle signal in dev and prod.
// Per-message / per-stream / per-state-change calls in the codebase are at `debug` level
// and stay silent unless explicitly opted into. To see the deep firehose locally:
//   cross-env LOG_LEVEL=debug npm run dev
// To temporarily debug a prod incident: set LOG_LEVEL=debug in the platform dashboard.
// Test mode is the one exception — defaults to 'error' so test output stays clean.
if (!process.env.LOG_LEVEL) {
  process.env.LOG_LEVEL = isTest ? 'error' : 'info';
}

export const LOG_LEVEL = process.env.LOG_LEVEL;

// ── 4. App version (read from package.json via npm) ──
// Falls back to '0.0.0' if not running via npm/tsx.
export const APP_VERSION = process.env.npm_package_version || '0.0.0';

// ── 5. Validate required secrets ──
// Fail loud at startup instead of crashing async during route init. Add new required
// secrets here as the app grows. ENCRYPTION_KEY is validated separately by
// ensureEncryptionKey() in server.ts because it has its own format requirements.
const REQUIRED_SECRETS = ['BETTER_AUTH_SECRET'] as const;

const missingSecrets = REQUIRED_SECRETS.filter((key) => !process.env[key]);
if (missingSecrets.length > 0) {
  throw new Error(
    `Missing required environment variable(s): ${missingSecrets.join(', ')}\n\n` +
    `These are required for the server to start. Generate a secret with:\n` +
    `  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"\n\n` +
    `Then add it to your .env file (or your hosting platform's environment variables).`
  );
}
