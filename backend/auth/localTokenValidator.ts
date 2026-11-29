// auth/localTokenValidator.ts
// Local single-user auth. Electron generates a random per-install token, passes
// it to this process as CRUX_LOCAL_TOKEN at spawn, and the renderer sends it on
// every request (Authorization: Bearer, or ?token= on GET for EventSource/<img>).
// Anything else on loopback gets 401. On success the request is bound to the
// one local identity; its slug picks the per-user data dir (see resolveLocalSlug).

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { CRUX_DATA_DIR } from '../config.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LOCAL-AUTH');

const HTTP_UNAUTHORIZED = 401;
const DEFAULT_LOCAL_SLUG = 'local';
const LOCAL_SLUG_FILE = '.local-slug';
const USER_DB_FILE = 'crux.db';

// Read once and scrub from the env so spawned children (opencode, agent shells) never see it.
const INSTALL_TOKEN = process.env.CRUX_LOCAL_TOKEN || '';
delete process.env.CRUX_LOCAL_TOKEN;
if (!INSTALL_TOKEN) log.warn('CRUX_LOCAL_TOKEN is not set - every authenticated route will return 401');

// ── Hosted relay JWT (cloud-device path only) ──
// The headless cloud container installs a hosted-issued JWT here after pairing;
// the bridge consumer / cloud sync use it to call hosted. Desktop never sets it.
// Deleted with the cloud path in T4.
let cachedBootstrapToken: string | null = null;
type BootstrapListener = (token: string | null) => void;
const bootstrapListeners = new Set<BootstrapListener>();

export const setBootstrapToken = (token: string | null): void => {
  if (cachedBootstrapToken === token) return;
  cachedBootstrapToken = token;
  log.info(token ? 'Bootstrap token installed' : 'Bootstrap token cleared');
  for (const listener of bootstrapListeners) {
    try { listener(token); } catch { /* listener errors mustn't break token install */ }
  }
};

export const getBootstrapToken = (): string | null => cachedBootstrapToken;

export const onBootstrapTokenChange = (listener: BootstrapListener): (() => void) => {
  bootstrapListeners.add(listener);
  if (cachedBootstrapToken) {
    try { listener(cachedBootstrapToken); } catch { /* ignore */ }
  }
  return () => { bootstrapListeners.delete(listener); };
};

// ── Local identity ──

const isUsableSlug = (slug: string): boolean =>
  slug.length > 0 && !slug.startsWith('.') && !/[\\/]/.test(slug);

const lastModifiedMs = (dir: string): number => {
  let latest = 0;
  for (const name of ['', USER_DB_FILE, `${USER_DB_FILE}-wal`]) {
    try { latest = Math.max(latest, fs.statSync(path.join(dir, name)).mtimeMs); } catch { /* missing */ }
  }
  return latest;
};

/**
 * Picks the slug (data folder name) for this install, once, and persists it in
 * <dataDir>/.local-slug. Upgrades from the hosted-login era keep their data:
 * one existing user folder → adopt it; several → the most recently modified;
 * none → 'local'. User data is never moved or renamed.
 */
export const resolveLocalSlug = (dataDir: string): string => {
  const slugFile = path.join(dataDir, LOCAL_SLUG_FILE);
  try {
    const saved = fs.readFileSync(slugFile, 'utf8').trim();
    if (isUsableSlug(saved)) return saved;
  } catch { /* first boot */ }

  let existing: string[] = [];
  try {
    existing = fs.readdirSync(dataDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isUsableSlug(entry.name))
      .map((entry) => entry.name)
      .filter((name) => fs.existsSync(path.join(dataDir, name, USER_DB_FILE)));
  } catch { /* data dir not created yet */ }

  let slug = DEFAULT_LOCAL_SLUG;
  if (existing.length === 1) {
    slug = existing[0];
    log.info(`Adopted existing user data folder "${slug}" as the local identity`);
  } else if (existing.length > 1) {
    existing.sort((a, b) => lastModifiedMs(path.join(dataDir, b)) - lastModifiedMs(path.join(dataDir, a)));
    slug = existing[0];
    log.warn(`Found ${existing.length} user data folders (${existing.join(', ')}); using most recent "${slug}"`);
  }

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(slugFile, `${slug}\n`);
  } catch (err) {
    log.warn(`Could not persist local slug: ${(err as Error)?.message}`);
  }
  return slug;
};

let localSlug: string | null = null;

export const getLocalIdentity = () => {
  localSlug ??= resolveLocalSlug(CRUX_DATA_DIR);
  // paid: T2 deletes the paid concept; until then nothing local is gated.
  return { id: localSlug, slug: localSlug, device: 'desktop' as const, paid: true };
};

/** Binds the request to the local identity without a token check (OAuth callbacks, which carry signed state). */
export const attachLocalIdentity = (req: FastifyRequest): void => {
  (req as any).authUser = getLocalIdentity();
  (req as any).authSession = null;
};

// ── Token check ──

const readHeaderToken = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

// EventSource and <img> can't set Authorization headers — the token rides as
// `?token=` there. GET only, to limit blast radius if a URL ever leaks.
const readQueryToken = (req: FastifyRequest): string | null => {
  if (req.method !== 'GET') return null;
  const query = req.query as { token?: unknown } | undefined;
  const token = query?.token;
  return typeof token === 'string' && token.length > 0 ? token : null;
};

const matchesInstallToken = (token: string): boolean => {
  if (!INSTALL_TOKEN) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(INSTALL_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const validateLocalToken = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const token = readHeaderToken(req) ?? readQueryToken(req);
  if (!token || !matchesInstallToken(token)) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Authentication required' });
    return;
  }
  attachLocalIdentity(req);
};
