// config/env.ts
// Environment loader & resolver. MUST be imported first by server-local.ts (before any other
// module reads process.env), because it's responsible for:
//
//   1. Resolving PROJECT_ROOT — the single source of truth for runtime resource paths
//      (.agents/, custom-plugin/, google-workspace/, skills/, node_modules/). Works
//      identically in dev (tsx) and the bundle (dist-local/server.cjs) so resource lookups
//      don't break when the build output directory changes.
//   2. Reading the right .env file based on NODE_ENV (.env.development | .env.production)
//      with .env as a fallback; only allowlisted keys reach process.env (see step 3)
//   3. Defaulting LOG_LEVEL to 'info' (curated lifecycle signal — same in dev and prod).
//      Set LOG_LEVEL=debug explicitly when you want the deep firehose:
//        cross-env LOG_LEVEL=debug npm run dev
//
// Usage:
//   import './config/env.js';                              // side-effect import (server-local.ts)
//   import { NODE_ENV, isDev, isProd, PROJECT_ROOT } from './config/env.js';

import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { PROJECT_ROOT } from './projectRoot.js';

// ── 1. PROJECT_ROOT ── (resolved in projectRoot.ts, which has no side effects)
export { PROJECT_ROOT };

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

// Secrets only the backend itself reads. Read once here and DELETED from process.env,
// so no child process (opencode, its agent shells and MCP servers, plugin loaders,
// helper CLIs) can inherit them, even one spawned without an explicit env: anything
// the agent runs could print them. Backend code reads them via backendSecret().
// opencode gets INTERNAL_API_SECRET and OPENCODE_SERVER_PASSWORD explicitly.
export const BACKEND_ONLY_SECRETS = [
  'ENCRYPTION_KEY',
  'OAUTH_STATE_SECRET',
  'CRUX_LOCAL_TOKEN',
  'INTERNAL_API_SECRET',
  'OPENCODE_SERVER_PASSWORD',
] as const;
export type BackendSecret = typeof BACKEND_ONLY_SECRETS[number];

// ── 3. Load .env files (env-specific first, then .env as fallback) ──
// Resolved relative to PROJECT_ROOT (not process.cwd()). Parsed into a private map, NOT
// into process.env: everything in process.env reaches opencode and agent shells. The real
// environment wins over the files; env-specific values win over .env. Only ENV_FILE_KEYS
// are copied into process.env; BACKEND_ONLY_SECRETS go straight to the secret map below;
// any other key in a .env is ignored (logged once). Tests (NODE_ENV=test) never read .env.
const envSpecificPath = path.resolve(PROJECT_ROOT, `.env.${NODE_ENV}`);
const defaultEnvPath  = path.resolve(PROJECT_ROOT, '.env');

const fileEnv: Record<string, string> = {};
if (!isTest) {
  for (const file of [envSpecificPath, defaultEnvPath]) {
    if (!fs.existsSync(file)) continue;
    for (const [key, value] of Object.entries(dotenv.parse(fs.readFileSync(file)))) {
      if (!(key in fileEnv)) fileEnv[key] = value;
    }
  }
}

// Non-secret config the code reads from process.env (CRUX_* named one by one: the per-spawn
// ones like CRUX_SESSION_ID/CRUX_USERNAME must not come from a file), plus the provider API keys the agent
// needs (same as keys saved in the UI, which opencode gets in its env anyway).
const ENV_FILE_KEYS = /^(LOG_LEVEL|PORT|CORS_ORIGIN|CHROME_PATH|OPENCODE_SERVER_USERNAME|CRUX_(DATA_DIR|BACKEND_PORT|APP_VERSION|IMAGE_MODEL|OPENCODE_PATH|OPENCODE_BASE_PORT|AGENT_OPENCODE_BASE_PORT|LOCAL_LLM_HOSTS|AX_HELPER_PATH|SKIP_CHROME_BRIDGE)|(GEMINI|OPENAI|ANTHROPIC|XAI|OPENROUTER|OPENCODE|TAVILY)_API_KEY)$/;
const ignoredFileKeys: string[] = [];
for (const [key, value] of Object.entries(fileEnv)) {
  if ((BACKEND_ONLY_SECRETS as readonly string[]).includes(key)) continue;
  if (!ENV_FILE_KEYS.test(key)) ignoredFileKeys.push(key);
  else if (process.env[key] === undefined) process.env[key] = value;
}
// Key names only, never values. The logger isn't loaded yet (it reads LOG_LEVEL).
if (ignoredFileKeys.length) console.warn(`[env] ignoring unknown .env keys (not passed to any process): ${ignoredFileKeys.join(', ')}`);

// ── 4. Resolve LOG_LEVEL ──
// Dev  → 'info'  : full lifecycle + per-message logs (title gen, gate stats, tool calls, token usage)
// Prod → 'warn'  : only warnings and errors reach stdout
// Test → 'error' : test output stays clean
// Override in any mode: set LOG_LEVEL env var or platform dashboard.
// To temporarily debug a prod incident: LOG_LEVEL=info (or =debug for the deep firehose).
if (!process.env.LOG_LEVEL) {
  process.env.LOG_LEVEL = isTest ? 'error' : isProd ? 'warn' : 'info';
}

export const LOG_LEVEL = process.env.LOG_LEVEL;

// ── 5. App version ──
// The desktop app passes its own version (app.getVersion()); standalone `npm run` gets npm's.
export const APP_VERSION = process.env.CRUX_APP_VERSION || process.env.npm_package_version || '0.0.0';

// Shared secret for /api/internal/* and /api/chrome-mcp (x-internal-secret).
// Random per boot unless set; opencode gets it via env (services/session/opencode.ts)
// so its plugin tools and MCP client can call back. Never log it.
export const INTERNAL_API_SECRET = process.env.INTERNAL_API_SECRET || fileEnv.INTERNAL_API_SECRET || crypto.randomBytes(32).toString('hex');


const backendSecrets = new Map<BackendSecret, string>();
for (const key of BACKEND_ONLY_SECRETS) {
  const value = process.env[key] || fileEnv[key];
  if (value) backendSecrets.set(key, value);
  delete process.env[key];
}
export const backendSecret = (key: BackendSecret): string | undefined => backendSecrets.get(key);

// Backend files are owner-only: server-local.ts calls restrictUmask() at boot. Agent children
// (opencode, agent shell) create files in the user's own folders, so they get the launch umask.
let launchUmask: number | null = null;
export const restrictUmask = (): void => { launchUmask = process.umask(0o077); };
/** Run a synchronous spawn/exec with the umask the app was launched with (the child inherits it). */
export const withLaunchUmask = <T>(start: () => T): T => {
  if (launchUmask === null) return start();
  const prev = process.umask(launchUmask);
  try { return start(); } finally { process.umask(prev); }
};

/** process.env minus BACKEND_ONLY_SECRETS (second layer, in case one was set again later). */
export const childProcessEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of BACKEND_ONLY_SECRETS) delete env[key];
  return env;
};
