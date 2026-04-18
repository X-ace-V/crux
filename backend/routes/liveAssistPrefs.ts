// routes/liveAssistPrefs.ts
// REST endpoints for the per-user live-assist preferences (explicit provider /
// model picks from the live-assist-filtered model menu).
//
//   GET    /api/live-assist/prefs            → { explicitProvider?, explicitModel? }
//   PUT    /api/live-assist/prefs   body=^   → 200 { ok: true }
//   DELETE /api/live-assist/prefs            → 200 { ok: true }   // back to "use default"

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  readUserLiveAssistPrefs,
  writeUserLiveAssistPrefs,
  clearUserLiveAssistPrefs,
} from '../services/liveAssist/userPrefs.js';
import {
  isLiveAssistProvider,
} from '../services/liveAssist/llm/types.js';
import { isModelSupportedForProvider } from '../services/liveAssist/llm/modelMap.js';

export const getLiveAssistPrefsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const prefs = readUserLiveAssistPrefs(userId) ?? {};
  return reply.send({
    explicitProvider: prefs.explicitProvider,
    explicitModel: prefs.explicitModel,
  });
};

interface PutBody {
  explicitProvider?: string;
  explicitModel?: string;
  useDeepgram?: boolean | null;
}

export const putLiveAssistPrefsRoute = async (
  req: FastifyRequest<{ Body: PutBody }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const body = req.body ?? {};
  const hasProviderField = 'explicitProvider' in body;
  const hasModelField = 'explicitModel' in body;
  const hasDeepgramField = 'useDeepgram' in body;

  const provider = typeof body.explicitProvider === 'string' ? body.explicitProvider : undefined;
  const model = typeof body.explicitModel === 'string' ? body.explicitModel : undefined;

  if (provider !== undefined && !isLiveAssistProvider(provider)) {
    return reply.code(400).send({ error: `Provider "${provider}" is not supported in Live Assist` });
  }
  if (provider && model && !isModelSupportedForProvider(provider, model)) {
    return reply.code(400).send({ error: `Model "${model}" is not supported for ${provider} in Live Assist` });
  }

  // Build only the fields the caller actually sent. The store merges with
  // existing so e.g. PUT { useDeepgram: false } leaves provider/model alone.
  const patch: Parameters<typeof writeUserLiveAssistPrefs>[1] = {};
  if (hasProviderField) patch.explicitProvider = provider;
  if (hasModelField) patch.explicitModel = model;
  if (hasDeepgramField) {
    patch.useDeepgram = body.useDeepgram === null ? undefined : Boolean(body.useDeepgram);
  }

  writeUserLiveAssistPrefs(userId, patch);
  return reply.send({ ok: true });
};

export const deleteLiveAssistPrefsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const userId = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  clearUserLiveAssistPrefs(userId);
  return reply.send({ ok: true });
};
