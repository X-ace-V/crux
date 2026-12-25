// routes/sessions/init.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { startEventListener } from '../../listeners/index.js';
import { createSession as createDbSession } from '../../services/storage/database.js';
import { generateSystemPrompt } from '../../services/session/systemPrompt.js';
import { ulid } from 'ulid';
import { registerProject } from '../../services/skills/projectRegistry.js';
import { deploySkillsToProject } from '../../services/skills/customSkills.js';
import { hasProviderKey, KEYLESS_PROVIDERS } from '../../services/storage/apiKeys.js';
import { isSubscriptionConnected } from '../../services/storage/subscriptions.js';
import { isLocalProvider } from '../../services/storage/localEndpoints.js';
import {
  createSession as smCreateSession,
  canCreateNewSession,
} from '../../services/session/sessionManager.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { contextModel } from '../../config/modelConfig.js';

const log = createLogger('INIT');

interface InitBody {
  folderPath: string;
  provider?: string;
  model?: string;
}

export const initRoute = async (req: FastifyRequest<{ Body: InitBody }>, reply: FastifyReply) => {
  const { folderPath, provider, model } = req.body;

  if (!folderPath) {
    return reply.code(400).send({ error: 'folderPath is required' });
  }

  if (!provider || !model) {
    return reply.code(400).send({ error: 'provider and model are required' });
  }

  const initSlug = (req as any).authUser?.slug;
  // Mirror the chat path's auth gate so folder-connect is allowed wherever a
  // message could be sent. A provider is usable via a saved key (BYOK), a saved
  // local endpoint (Ollama etc. — keyless), a connected OAuth subscription, OR
  // the first-party opencode gateway whose free models work with no key at all.
  // Only reject when none of these apply (paid BYOK provider with no key).
  if (
    !KEYLESS_PROVIDERS.has(provider) &&
    !hasProviderKey(provider, initSlug) &&
    !isLocalProvider(provider, initSlug) &&
    !isSubscriptionConnected(provider, initSlug)
  ) {
    return reply.code(400).send({ error: 'API key is not set' });
  }

  if (!canCreateNewSession()) {
    return reply.code(429).send({ error: 'Maximum concurrent sessions reached. Close a session first.' });
  }

  const userId = (req as any).authUser?.id || null;
  const username = (req as any).authUser?.slug;
  if (!userId || !username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  try {
    registerProject(folderPath, username);

    // Skills must be deployed before OpenCode spawns — it reads .opencode/skills/ on startup
    await deploySkillsToProject(folderPath, username);

    const newSessionId = ulid();

    const sessionState = await smCreateSession({
      sessionId: newSessionId,
      userId,
      username,
      folderPath,
      sandboxMode: false,
      provider,
      model,
      // Folder init happens from the desktop app — gate bash behind approval.
      gateBash: true,
    });

    log.info('OpenCode server running, session created');

    // userId enables per-user session isolation. We store the slug (username),
    // not the CUID, to match the rest of the codebase — getSessionsPaginated
    // filters by slug, so storing the CUID here would hide folder-connect
    // sessions from the sidebar after restart.
    await createDbSession(newSessionId, 'opencode', folderPath, null, username);
    log.debug(`New database session created: ${newSessionId}`);

    // Persisted for session resumption after restart
    const opencodeProjectId = (sessionState.opencodeSession as any)?.projectID || null;
    const { updateSession } = await import('../../services/storage/database.js');
    await updateSession(newSessionId, {
      opencodeSessionId: sessionState.opencodeSession!.id,
      opencodeProjectId,
    });
    log.debug(`Stored OpenCode session ID: ${sessionState.opencodeSession!.id}, projectID: ${opencodeProjectId}`);

    // System prompt includes file operation permissions scoped to folderPath
    const systemPrompt = generateSystemPrompt(folderPath, model, provider);
    if (sessionState.client) {
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession!.id },
        body: {
          noReply: true,
          model: contextModel(provider, model),
          parts: [{ type: 'text', text: systemPrompt }],
        },
      });
      log.debug('System prompt injected');
    }

    startEventListener(sessionState);

    log.info(`Folder connected: ${folderPath}`);

    return {
      success: true,
      sessionId: newSessionId,
      opencodeSessionId: sessionState.opencodeSession!.id,
      opencodeProjectId,
      folderPath,
      mode: 'opencode',
    };
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.error(`Init failed: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};
