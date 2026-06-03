// routes/settingsProfile.ts
// Narrow endpoint pair backing the General settings page's Profile section.
// (Full name is NOT here — it's sourced from the account record at signup and
// rendered read-only by the frontend.)
//
//   - preferredName → USER.md key "preferred_name".
//   - workFunction  → USER.md key "work_function".
//   - soul          → SOUL.md (the user-authored identity/style layer). This is
//     the free-text "tell Crux about yourself" box, capped at SOUL_LIMIT chars.
//
// preferredName/workFunction write to USER.md; soul writes to SOUL.md. Blank
// fields remain a no-op so saves never wipe existing content.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  ensureMarkdownMemoryFiles,
  getKeyedMarkdownMemoryEntry,
  upsertKeyedMarkdownMemoryEntry,
  readSoul,
  writeSoul,
  removeKeyedMarkdownMemoryEntry,
  SOUL_LIMIT,
} from '../services/memory/markdownMemory.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SETTINGS_PROFILE');

// ── Field → USER.md key mapping ──
// Kept in one place so the GET and PUT handlers never drift out of sync.
// (soul is handled separately — it lives in SOUL.md, not USER.md.)

const PROFILE_FIELDS = {
  preferredName: 'preferred_name',
  workFunction: 'work_function',
} as const;

type ProfileFieldName = keyof typeof PROFILE_FIELDS;

interface ProfilePayload {
  preferredName: string;
  workFunction: string;
  soul: string;
}

// ── GET /api/settings/profile ──

export const getSettingsProfileRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  try {
    ensureMarkdownMemoryFiles(username);
    const entries = await Promise.all(
      (Object.entries(PROFILE_FIELDS) as [ProfileFieldName, string][]).map(
        async ([field, key]) => [field, getKeyedMarkdownMemoryEntry(username, 'user', key) ?? ''] as const,
      ),
    );

    const payload: ProfilePayload = {
      preferredName: '',
      workFunction: '',
      // SOUL.md is the home for the free-text "about you" field. Fall back to
      // the legacy USER.md "personal_preferences" key so users who saved before
      // this moved to SOUL.md still see their text (and re-save migrates it).
      soul: readSoul(username) || getKeyedMarkdownMemoryEntry(username, 'user', 'personal_preferences') || '',
    };
    for (const [field, value] of entries) {
      payload[field] = value;
    }

    return payload;
  } catch (error) {
    log.error('GET /api/settings/profile failed:', error);
    return reply.code(500).send({ error: 'Failed to load profile settings' });
  }
};

// ── PUT /api/settings/profile ──

const MAX_FIELD_CHARS = 500;

const sanitizeField = (value: unknown, limit = MAX_FIELD_CHARS): string => {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, limit);
};

export const putSettingsProfileRoute = async (
  req: FastifyRequest<{ Body: Partial<ProfilePayload> }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  const body = req.body ?? {};
  const sanitized: ProfilePayload = {
    preferredName: sanitizeField(body.preferredName),
    workFunction: sanitizeField(body.workFunction),
    soul: sanitizeField(body.soul, SOUL_LIMIT),
  };

  try {
    let writesAttempted = 0;
    let writesSucceeded = 0;
    ensureMarkdownMemoryFiles(username);

    for (const [field, key] of Object.entries(PROFILE_FIELDS) as [ProfileFieldName, string][]) {
      const value = sanitized[field];
      if (!value) continue; // Blank = no-op. Never deletes existing facts.
      writesAttempted += 1;

      try {
        upsertKeyedMarkdownMemoryEntry(username, 'user', key, value);
        writesSucceeded += 1;
      } catch (error) {
        log.warn(`Failed to upsert settings field ${field}:`, error);
      }
    }

    // SOUL.md write goes through its own helper (separate file, separate limit).
    if (sanitized.soul) {
      writesAttempted += 1;
      try {
        writeSoul(username, sanitized.soul);
        writesSucceeded += 1;
        // Migration: this free-text used to live in USER.md under
        // "personal_preferences". Now that it's in SOUL.md, retire the legacy
        // key so it isn't duplicated in the prompt or left as a stale entry the
        // agent's self-edit memory tool would surface.
        if (removeKeyedMarkdownMemoryEntry(username, 'user', 'personal_preferences')) {
          log.info('Migrated legacy personal_preferences from USER.md to SOUL.md');
        }
      } catch (error) {
        log.warn('Failed to write SOUL.md from settings:', error);
      }
    }

    log.info(`Settings profile saved: ${writesSucceeded}/${writesAttempted} field(s) written`);
    return { success: true, written: writesSucceeded, attempted: writesAttempted };
  } catch (error) {
    log.error('PUT /api/settings/profile failed:', error);
    return reply.code(500).send({ error: 'Failed to save profile settings' });
  }
};
