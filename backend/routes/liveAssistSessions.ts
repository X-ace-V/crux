// routes/liveAssistSessions.ts
// REST endpoints backing the search modal:
//
//   GET    /api/live-assist/sessions            → list (id, title, counts, lastActivity)
//   GET    /api/live-assist/sessions/:id        → full message history for resume
//   DELETE /api/live-assist/sessions/:id        → hard delete (cascades to messages)
//   PUT    /api/live-assist/sessions/:id/persona → set/clear the session persona
//
// All scoped to the authenticated user. The session row's user_id check
// inside sessionStore.ts means a leaked session id can't be read or deleted
// by anyone else.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  listLiveSessions,
  loadSessionMessages,
  deleteLiveSession,
  getLiveSessionPersona,
  setLiveSessionPersona,
} from '../services/liveAssist/sessionStore.js';
import { createHash } from 'crypto';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LIVE-SESSIONS');

const PERSONA_MAX_LENGTH = 3000;

/**
 * Sanitize a user-supplied persona string before persisting:
 *   1. NFC unicode normalization (prevents lookalike/combining-char jailbreaks).
 *   2. Strip C0/C1 control chars except \n and \t (protects the fenced prompt
 *      structure from escape-sequence shenanigans).
 *   3. Strip zero-width chars (ZWJ/ZWNJ/ZWSP/BOM) — common obfuscation vector.
 *   4. Collapse runs of >2 consecutive blank lines (keep intentional spacing,
 *      kill "push the rest of the prompt off-screen" attacks).
 *   5. Trim outer whitespace.
 *   6. Enforce 3000-char hard cap (returns null with oversize flag for 400).
 *
 * Returns { ok: string } for the canonical sanitized value, { ok: null } for
 * "erase persona" (empty after trim), or { tooLong: true } when the sanitized
 * body still exceeds the cap.
 */
// Zero-width + BOM stripping regex built from explicit code points so the
// source file stays ASCII-safe across editors and line endings.
// Covers: ZWSP U+200B, ZWNJ U+200C, ZWJ U+200D, WORD JOINER U+2060, BOM U+FEFF.
const ZERO_WIDTH_CODEPOINTS = [0x200b, 0x200c, 0x200d, 0x2060, 0xfeff];
const ZERO_WIDTH_RE = new RegExp(
  '[' + ZERO_WIDTH_CODEPOINTS.map((cp) => String.fromCharCode(cp)).join('') + ']',
  'g',
);

const sanitizePersona = (raw: unknown): { ok?: string | null; tooLong?: boolean } => {
  if (raw === null || raw === undefined) return { ok: null };
  if (typeof raw !== 'string') return { ok: null };
  let s = raw.normalize('NFC');
  // Strip C0 (0x00-0x1F except \n=0x0A, \t=0x09) and C1 (0x7F-0x9F) controls.
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[\x00-\x08\x0B-\x1F\x7F-\x9F]/g, '');
  s = s.replace(ZERO_WIDTH_RE, '');
  // Collapse 3+ consecutive newlines down to 2.
  s = s.replace(/\n{3,}/g, '\n\n');
  s = s.trim();
  if (s.length === 0) return { ok: null };
  if (s.length > PERSONA_MAX_LENGTH) return { tooLong: true };
  return { ok: s };
};

export const listLiveSessionsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const sessions = listLiveSessions(userId);
  return reply.send({ sessions });
};

export const getLiveSessionRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { id } = req.params;
  const messages = loadSessionMessages(id, userId);
  const persona = getLiveSessionPersona(id, userId);
  if (messages.length === 0 && persona === null) {
    // Either the session doesn't exist OR it's empty with no persona / not ours.
    // An empty session with only a persona is still valid — the user authored
    // content for it before any turn dispatched.
    return reply.code(404).send({ error: 'Session not found' });
  }
  return reply.send({ id, messages, persona });
};

export const putLiveSessionPersonaRoute = async (
  req: FastifyRequest<{ Params: { id: string }; Body: { persona?: unknown } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { id } = req.params;
  const body = req.body ?? {};
  const result = sanitizePersona(body.persona);
  if (result.tooLong) {
    return reply.code(400).send({ error: 'Persona exceeds 3000-character limit.' });
  }
  const canonical = result.ok ?? null;
  setLiveSessionPersona(id, userId, canonical);
  // Audit log: hash + length only, never the body itself. Lets us correlate
  // issues without retaining the raw persona in logs.
  const hash = canonical
    ? createHash('sha256').update(canonical).digest('hex').slice(0, 12)
    : 'none';
  log.info(`persona update id=${id} user=${userId} hash=${hash} len=${canonical?.length ?? 0}`);
  return reply.send({ id, persona: canonical });
};

export const deleteLiveSessionRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { id } = req.params;
  const ok = deleteLiveSession(id, userId);
  if (!ok) return reply.code(404).send({ error: 'Session not found' });
  log.info(`deleted live session ${id} (user=${userId})`);
  return reply.send({ ok: true });
};
