// routes/settingsProfile.ts
// Narrow endpoint pair backing the General settings page's Profile section.
// Three UI fields (Full name is NOT here — it's sourced from the account
// record at signup and rendered read-only by the frontend):
//
//   - preferredName → USER.md key "preferred_name".
//
//   - workFunction / personalPreferences → USER.md keys "work_function" and
//     "personal_preferences".
//
// Profile settings write directly to USER.md. Blank fields remain a no-op.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  ensureMarkdownMemoryFiles,
  getKeyedMarkdownMemoryEntry,
  upsertKeyedMarkdownMemoryEntry,
} from '../services/memory/markdownMemory.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SETTINGS_PROFILE');

// ── Field → USER.md key mapping ──
// Kept in one place so the GET and PUT handlers never drift out of sync.

const PROFILE_FIELDS = {
  preferredName: 'preferred_name',
  workFunction: 'work_function',
  personalPreferences: 'personal_preferences',
} as const;

type ProfileFieldName = keyof typeof PROFILE_FIELDS;

interface ProfilePayload {
  preferredName: string;
  workFunction: string;
  personalPreferences: string;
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
      personalPreferences: '',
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

const sanitizeField = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_FIELD_CHARS);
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
    personalPreferences: sanitizeField(body.personalPreferences),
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

    log.info(`Settings profile saved: ${writesSucceeded}/${writesAttempted} field(s) written`);
    return { success: true, written: writesSucceeded, attempted: writesAttempted };
  } catch (error) {
    log.error('PUT /api/settings/profile failed:', error);
    return reply.code(500).send({ error: 'Failed to save profile settings' });
  }
};
