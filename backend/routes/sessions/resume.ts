// routes/sessions/resume.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  getSession as getOpencodeSession,
  createSession as createOpencodeSession,
} from '../../services/session/opencode.js';
import { startEventListener } from '../../listeners/index.js';
import { getSession, updateSession } from '../../services/storage/database.js';
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../../services/session/systemPrompt.js';
import { buildConversationReplay } from '../../services/session/contextReplay.js';
import { hasProviderKey, KEYLESS_PROVIDERS } from '../../services/storage/apiKeys.js';
import { isSubscriptionConnected } from '../../services/storage/subscriptions.js';
import { isLocalProvider } from '../../services/storage/localEndpoints.js';
import {
  createSession as smCreateSession,
  getSession as smGetSession,
  canCreateNewSession,
} from '../../services/session/sessionManager.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { contextModel } from '../../config/modelConfig.js';

const log = createLogger('RESUME');

interface ResumeParams {
  id: string;
}

interface ResumeBody {
  provider?: string;
  model?: string;
}

export const resumeSessionRoute = async (
  req: FastifyRequest<{ Params: ResumeParams; Body: ResumeBody }>,
  reply: FastifyReply
) => {
  const { id: sessionId } = req.params;
  const { provider, model } = req.body || {};

  if (!provider || !model) {
    return reply.code(400).send({ error: 'provider and model are required' });
  }

  const resumeSlug = (req as any).authUser?.slug;
  // Mirror the chat path's auth gate (see init.ts): keyless opencode gateway,
  // local endpoints, and connected subscriptions are all allowed past the key
  // check; only a paid BYOK provider with no key is rejected.
  if (
    !KEYLESS_PROVIDERS.has(provider) &&
    !hasProviderKey(provider, resumeSlug) &&
    !isLocalProvider(provider, resumeSlug) &&
    !isSubscriptionConnected(provider, resumeSlug)
  ) {
    return reply.code(400).send({ error: 'API key is not set' });
  }

  try {
    const dbSession = await getSession(sessionId);
    if (!dbSession) {
      return reply.code(404).send({ error: 'Session not found' });
    }
    // Sessions store username (slug) as userId, not the CUID
    const userSlug = (req as any).authUser?.slug;
    const userCuid = (req as any).authUser?.id;
    if (dbSession.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    const { folderPath } = dbSession;
    const isSandbox = !folderPath;

    const userId = (req as any).authUser?.id || null;

    let sessionState = smGetSession(sessionId);

    if (sessionState && sessionState.client && sessionState.opencodeSession) {
      sessionState.userId = userId;
      sessionState.currentModel = model;
      sessionState.currentProvider = provider;

      log.info(`Session ${sessionId} already running, set as active`);
      return {
        success: true,
        sessionId,
        mode: isSandbox ? 'sandbox' : 'opencode',
        folderPath: folderPath || null,
        resumed: true,
        message: 'Session already running, set as active',
      };
    }

    if (!canCreateNewSession()) {
      return reply.code(429).send({ error: 'Maximum concurrent sessions reached. Close a session first.' });
    }

    // Reuse stored sandboxPath — preserves files from previously adopted sessions
    const username = (req as any).authUser?.slug;
    if (!userId || !username) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    sessionState = await smCreateSession({
      sessionId,
      userId,
      username,
      folderPath: isSandbox ? null : folderPath,
      sandboxMode: isSandbox,
      sandboxPath: isSandbox ? (dbSession.sandboxPath ?? undefined) : undefined,
      provider,
      model,
      // Resumed from the desktop app / overlay UI — gate bash regardless of the
      // session's original surface, since the user is here at the desktop now.
      gateBash: true,
    });

    const storedOpencodeSessionId = dbSession.opencodeSessionId;
    const storedProjectId = dbSession.opencodeProjectId;
    let opencodeSessionId: string;
    let opencodeProjectId: string | null = storedProjectId;
    let isResumedSession = false;

    log.debug(`Stored OpenCode data - sessionId: ${storedOpencodeSessionId}, projectId: ${storedProjectId}`);

    if (storedOpencodeSessionId) {
      log.debug(`Attempting to resume OpenCode session: ${storedOpencodeSessionId}`);

      const existingSession = await getOpencodeSession(sessionState, storedOpencodeSessionId);

      if (existingSession) {
        opencodeSessionId = existingSession.id;
        opencodeProjectId = (existingSession as any).projectID || storedProjectId;
        isResumedSession = true;
        sessionState.opencodeSession = existingSession;
        log.info(`Successfully resumed OpenCode session: ${opencodeSessionId}`);
      } else {
        log.info('OpenCode session not found, creating fresh session');
        const newSession = await createOpencodeSession(sessionState);
        opencodeSessionId = newSession.id;
        opencodeProjectId = (newSession as any).projectID || null;

        if (sessionState.client) {
          const systemPrompt = isSandbox
            ? generateSandboxSystemPrompt(sessionState.sandboxPath, model, provider)
            : generateSystemPrompt(folderPath!, model, provider);

          await sessionState.client.session.prompt({
            path: { id: opencodeSessionId },
            body: {
              noReply: true,
              model: contextModel(provider, model),
              parts: [{ type: 'text', text: systemPrompt }],
            },
          });
          log.debug(`System prompt injected (${isSandbox ? 'sandbox' : 'full'} mode)`);

          if (dbSession.messages.length > 0) {
            const conversationContext = buildConversationReplay(dbSession.messages);
            await sessionState.client.session.prompt({
              path: { id: opencodeSessionId },
              body: { noReply: true, model: contextModel(provider, model), parts: [{ type: 'text', text: conversationContext }] },
            });
            log.debug(`Conversation context injected (${dbSession.messages.length} messages)`);
          }
        }

        await updateSession(sessionId, { opencodeSessionId, opencodeProjectId });
        log.debug(`Updated DB with new OpenCode session: ${opencodeSessionId}`);
      }
    } else {
      log.info('No stored OpenCode session, creating new');
      const newSession = await createOpencodeSession(sessionState);
      opencodeSessionId = newSession.id;
      opencodeProjectId = (newSession as any).projectID || null;

      if (sessionState.client) {
        const systemPrompt = isSandbox
          ? generateSandboxSystemPrompt(sessionState.sandboxPath, model, provider)
          : generateSystemPrompt(folderPath!, model, provider);

        await sessionState.client.session.prompt({
          path: { id: opencodeSessionId },
          body: {
            noReply: true,
              model: contextModel(provider, model),
            parts: [{ type: 'text', text: systemPrompt }],
          },
        });
        log.debug(`System prompt injected (${isSandbox ? 'sandbox' : 'full'} mode)`);

          if (dbSession.messages.length > 0) {
            const conversationContext = buildConversationReplay(dbSession.messages);
            await sessionState.client.session.prompt({
              path: { id: opencodeSessionId },
              body: { noReply: true, model: contextModel(provider, model), parts: [{ type: 'text', text: conversationContext }] },
            });
            log.debug(`Conversation context injected (${dbSession.messages.length} messages)`);
          }
      }

      await updateSession(sessionId, { opencodeSessionId, opencodeProjectId });
      log.debug(`Stored new OpenCode session: ${opencodeSessionId}`);
    }

    startEventListener(sessionState);

    log.info(`Session ${sessionId} resumed (${isSandbox ? 'sandbox' : 'folder'} mode)`);

    return {
      success: true,
      sessionId,
      mode: isSandbox ? 'sandbox' : 'opencode',
      folderPath: folderPath || null,
      resumed: isResumedSession,
      message: isResumedSession
        ? 'Session resumed with full context'
        : 'Fresh session created',
    };
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.error(`Resume failed: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};
