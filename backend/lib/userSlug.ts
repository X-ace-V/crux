// lib/userSlug.ts
// Resolves a unique username slug for per-user data directories.
// Slug is stored in the User.slug column in Neon for consistency.

import { prisma } from './prisma.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH');

/**
 * Slugify a name: lowercase, replace non-alphanumeric with hyphens, trim hyphens.
 */
const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'user';

/**
 * Resolve (or create) a unique slug for a user.
 * - If user already has a slug, return it.
 * - Otherwise, slugify their name and handle collisions by appending a number.
 * - Stores the slug in Neon so it's stable across restarts.
 */
export const resolveUserSlug = async (userId: string): Promise<string> => {
  // Check if user already has a slug
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error(`User not found: ${userId}`);

  if (user.slug) return user.slug;

  // Generate slug from name
  const baseName = user.name || user.email.split('@')[0];
  const baseSlug = slugify(baseName);

  // Check for collisions
  let slug = baseSlug;
  let counter = 1;
  while (true) {
    const existing = await prisma.user.findUnique({ where: { slug } });
    if (!existing) break;
    // Collision — another user has this slug
    slug = `${baseSlug}-${counter}`;
    counter++;
  }

  // Save slug to Neon
  await prisma.user.update({
    where: { id: userId },
    data: { slug },
  });

  log.info(`Assigned slug "${slug}" to user ${userId}`);
  return slug;
};
