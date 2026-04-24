// lib/userSlug.ts
// Resolves a unique username slug for per-user data directories.
// Slug is stored in the User.slug column in Neon for consistency.

import { prisma } from './prisma.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH');
const PERF_LOGS = process.env.AUTH_PERF_LOGS === '1';

// Slugs are immutable once assigned, so an in-process cache is safe.
// Eliminates a Neon round-trip on every authenticated request.
const slugCache = new Map<string, string>();

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'user';

/**
 * If user already has a slug, returns it. Otherwise slugifies their name,
 * handles collisions with a numeric suffix, and persists to Neon.
 */
export const resolveUserSlug = async (userId: string): Promise<string> => {
  const cached = slugCache.get(userId);
  if (cached) {
    if (PERF_LOGS) log.info(`[PERF] resolveUserSlug HIT (in-memory)`);
    return cached;
  }

  const t0 = performance.now();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { slug: true, name: true, email: true },
  });
  if (PERF_LOGS) log.info(`[PERF] resolveUserSlug MISS — Neon query: ${(performance.now() - t0).toFixed(1)}ms`);
  if (!user) throw new Error(`User not found: ${userId}`);

  if (user.slug) {
    slugCache.set(userId, user.slug);
    return user.slug;
  }

  const baseName = user.name || user.email.split('@')[0];
  const baseSlug = slugify(baseName);

  let slug = baseSlug;
  let counter = 1;
  while (true) {
    const existing = await prisma.user.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!existing) break;
    slug = `${baseSlug}-${counter}`;
    counter++;
  }

  await prisma.user.update({
    where: { id: userId },
    data: { slug },
  });

  slugCache.set(userId, slug);
  log.debug(`Assigned slug to user`);  // both slug and userId are PII
  return slug;
};

/** Clear the cached slug for a user (e.g. on account deletion). */
export const invalidateUserSlugCache = (userId: string): void => {
  slugCache.delete(userId);
};

/** Warm the cache with a slug we already have (e.g. from a sign-in response). */
export const primeUserSlugCache = (userId: string, slug: string): void => {
  if (userId && slug) slugCache.set(userId, slug);
};
