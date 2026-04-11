// routes/settingsProfile.ts
// Narrow endpoint pair backing the General settings page's Profile section.
// Three UI fields (Full name is NOT here — it's sourced from the account
// record at signup and rendered read-only by the frontend):
//
//   - preferredName → mirror of identity/preferred_name. Auto-filled on load
//     from whatever is in user_facts (chat-learned or previously saved).
//     Saving overwrites.
//
//   - workFunction / personalPreferences → user-declared signals, stored
//     under *.declared keys so they coexist with any chat-extracted
//     equivalents instead of clobbering them. Both the declared and the
//     learned values flow into the always-on core block, so the agent
//     treats them as a union of signals.
//
// Writes go through upsertUserFact (confidence 1.0, source_session null) so
// the existing conflict-resolution + semantic-dedup logic handles everything.
// Blank fields on save are a no-op — the settings page never deletes facts.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  getActiveFactByKey,
  upsertUserFact,
  type FactCategory,
} from '../services/storage/database.js';
import { buildFactEmbeddingText } from '../services/ai/factExtractor.js';
import { generateEmbedding, getEmbeddingModelName } from '../services/ai/embeddings.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SETTINGS_PROFILE');

// ── Field → (category, key) mapping ──
// Kept in one place so the GET and PUT handlers never drift out of sync.

interface ProfileFieldSpec {
  category: FactCategory;
  factKey: string;
}

const PROFILE_FIELDS = {
  preferredName: { category: 'identity', factKey: 'preferred_name' },
  workFunction: { category: 'identity', factKey: 'job.declared' },
  personalPreferences: { category: 'workstyle', factKey: 'prefs.user_declared' },
} as const satisfies Record<string, ProfileFieldSpec>;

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
    const entries = await Promise.all(
      (Object.entries(PROFILE_FIELDS) as [ProfileFieldName, ProfileFieldSpec][]).map(
        async ([field, spec]) => {
          const fact = await getActiveFactByKey(spec.category, spec.factKey);
          return [field, fact?.value ?? ''] as const;
        },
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
    const embeddingModel = getEmbeddingModelName();
    let writesAttempted = 0;
    let writesSucceeded = 0;

    for (const [field, spec] of Object.entries(PROFILE_FIELDS) as [ProfileFieldName, ProfileFieldSpec][]) {
      const value = sanitized[field];
      if (!value) continue; // Blank = no-op. Never deletes existing facts.
      writesAttempted += 1;

      const embeddingText = buildFactEmbeddingText(spec.category, spec.factKey, value);
      const embedded = await generateEmbedding(embeddingText).catch(() => null);

      try {
        await upsertUserFact({
          category: spec.category,
          factKey: spec.factKey,
          value,
          confidence: 1.0,
          sensitivity: 'normal',
          sourceSession: null,
          embedding: embedded?.vector ?? null,
          embeddingModel: embedded ? embeddingModel : null,
          embeddingDimensions: embedded?.dimensions ?? null,
        });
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
