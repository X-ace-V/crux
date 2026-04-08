// lib/userSlug.ts
// Resolves a unique username slug for per-user data directories.
// Slug is stored in the User.slug column in Neon for consistency.

import { prisma } from './prisma.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH');

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'user';

/**
 * If user already has a slug, returns it. Otherwise slugifies their name,
 * handles collisions with a numeric suffix, and persists to Neon.
 */
export const resolveUserSlug = async (userId: string): Promise<string> => {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error(`User not found: ${userId}`);

  if (user.slug) return user.slug;

  const baseName = user.name || user.email.split('@')[0];
  const baseSlug = slugify(baseName);

  let slug = baseSlug;
  let counter = 1;
  while (true) {
    const existing = await prisma.user.findUnique({ where: { slug } });
    if (!existing) break;
    slug = `${baseSlug}-${counter}`;
    counter++;
  }

  await prisma.user.update({
    where: { id: userId },
    data: { slug },
  });

  log.debug(`Assigned slug to user`);  // both slug and userId are PII
  return slug;
};
