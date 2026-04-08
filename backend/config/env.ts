// config/env.ts
// Environment loader & resolver. MUST be imported first by server.ts (before any other
// module reads process.env), because it's responsible for:
//
//   1. Resolving PROJECT_ROOT — the single source of truth for runtime resource paths
//      (.agents/, custom-plugin/, google-workspace/, skills/, node_modules/). Works
//      identically in dev (tsx) and prod (node dist/server.js) so resource lookups
//      don't break when the build output directory changes.
//   2. Loading the right .env file based on NODE_ENV (.env.development | .env.production)
//      with .env as a fallback for keys not specified in the env-specific file
//   3. Defaulting LOG_LEVEL to 'info' (curated lifecycle signal — same in dev and prod).
//      Set LOG_LEVEL=debug explicitly when you want the deep firehose:
//        cross-env LOG_LEVEL=debug npm run dev
//   4. Validating that required secrets (e.g. BETTER_AUTH_SECRET) are present so the
//      server fails loud and early instead of crashing async during route init.
//
// Usage:
//   import './config/env.js';                              // side-effect import (server.ts)
//   import { NODE_ENV, isDev, isProd, PROJECT_ROOT } from './config/env.js';

import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

// ── 1. Resolve PROJECT_ROOT ──
// Walks up from this file's directory until it finds a package.json. Works in both:
//   dev:  backend/config/env.ts        → walks up to backend/    (has package.json)
//   prod: backend/dist/config/env.js   → walks up to backend/    (has package.json)
// The result is the same physical directory in both modes, so runtime resource lookups
// (.agents/, custom-plugin/, google-workspace/, etc.) work identically without copying
// files into dist/ or relying on process.cwd() (which can be set by however the user
// invokes the command).
const findProjectRoot = (startDir: string): string => {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not resolve PROJECT_ROOT: walked from ${startDir} to filesystem root and found no package.json`
      );
    }
    dir = parent;
  }
};

const envFileDir = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = findProjectRoot(envFileDir);

// ── 2. Resolve NODE_ENV ──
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

// ── 3. Load .env files (env-specific first, then .env as fallback) ──
// Resolved relative to PROJECT_ROOT (not process.cwd()) so env loading works regardless
// of where the user invoked the command from. dotenv does not override existing
// process.env vars by default — so env-specific values win, .env fills in any gaps.
const envSpecificPath = path.resolve(PROJECT_ROOT, `.env.${NODE_ENV}`);
const defaultEnvPath  = path.resolve(PROJECT_ROOT, '.env');

if (fs.existsSync(envSpecificPath)) {
  dotenv.config({ path: envSpecificPath });
}
if (fs.existsSync(defaultEnvPath)) {
  dotenv.config({ path: defaultEnvPath });
}

// ── 4. Resolve LOG_LEVEL ──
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

// ── 5. App version (read from package.json via npm) ──
// Falls back to '0.0.0' if not running via npm/tsx.
export const APP_VERSION = process.env.npm_package_version || '0.0.0';

// ── 6. Validate required secrets ──
// Fail loud at startup instead of crashing async during route init. Add new required
// secrets here as the app grows. ENCRYPTION_KEY is validated separately by
// ensureEncryptionKey() in server.ts because it has its own format requirements.
//
// ADMIN_API_KEY is the bearer token for /admin/* routes (the local-only analytics dashboard).
// Required so admin routes can never accidentally serve public traffic.
//
// ANALYTICS_DATABASE_URL is the connection string for the second Neon project that
// stores events/errors/http_requests. Required in prod; optional in dev (analytics
// degrades gracefully — writes become no-ops, backend still runs).
//
// DISCORD_ERROR_WEBHOOK is optional everywhere. If unset, error alerts are no-ops.
const REQUIRED_SECRETS = ['BETTER_AUTH_SECRET', 'ADMIN_API_KEY'] as const;
if (isProd) {
  // ANALYTICS_DATABASE_URL is only required in prod — local dev can run without analytics
  (REQUIRED_SECRETS as readonly string[]).concat(['ANALYTICS_DATABASE_URL']);
}

const missingSecrets = REQUIRED_SECRETS.filter((key) => !process.env[key]);
if (missingSecrets.length > 0) {
  throw new Error(
    `Missing required environment variable(s): ${missingSecrets.join(', ')}\n\n` +
    `These are required for the server to start. Generate a secret with:\n` +
    `  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"\n\n` +
    `Then add it to your .env file (or your hosting platform's environment variables).`
  );
}

export const ADMIN_API_KEY        = process.env.ADMIN_API_KEY!;
export const ANALYTICS_DATABASE_URL = process.env.ANALYTICS_DATABASE_URL || '';
export const DISCORD_ERROR_WEBHOOK = process.env.DISCORD_ERROR_WEBHOOK || '';
