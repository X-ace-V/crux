// routes/resume.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  getSession as getOpencodeSession,
  createSession as createOpencodeSession,
  authenticate,
} from '../../services/session/opencode.js';
import { startEventListener } from '../../listeners/index.js';
import { globalState, SessionState } from '../../state.js';
import { getSession, updateSession } from '../../services/storage/database.js';
import { getUserPaths } from '../../config.js';
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../../services/session/systemPrompt.js';
import { buildConversationReplay } from '../../services/session/contextReplay.js';
import { getProviderKey } from '../../services/storage/apiKeys.js';
import {
  createSession as smCreateSession,
  getSession as smGetSession,
  canCreateNewSession,
} from '../../services/session/sessionManager.js';
import { generateSessionSummary } from '../../services/ai/dailySummary.js';
import { createLogger } from '../../utils/logger.js';
import path from 'path';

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
  const apiKey = getProviderKey(provider, resumeSlug);
  if (!apiKey) {
    return reply.code(400).send({
      error: `API key is not set`,
    });
  }

  try {
    // Trigger summary for the outgoing session (fire-and-forget)
    const outgoingSessionId = globalState.activeSessionId;
    if (outgoingSessionId && outgoingSessionId !== sessionId) {
      const outgoingState = smGetSession(outgoingSessionId);
      const outgoingDb = await getSession(outgoingSessionId).catch(() => null);
      if (outgoingDb?.needsSummary && outgoingState && outgoingState.username) {
        generateSessionSummary(
          outgoingSessionId,
          outgoingState.currentProvider,
          outgoingState.currentModel,
          outgoingState.username,
        ).catch(err => log.error('Summary failed for outgoing session:', err));
      }
    }

    // Fetch session from database + verify ownership
    const dbSession = await getSession(sessionId);
    if (!dbSession) {
      return reply.code(404).send({ error: 'Session not found' });
    }
    const requestingUserId = (req as any).authUser?.id;
    if (dbSession.userId && requestingUserId && dbSession.userId !== requestingUserId) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    const { folderPath, mode } = dbSession;
    const isSandbox = !folderPath;

    // Extract authenticated user ID
    const userId = (req as any).authUser?.id || null;

    // Check if this session already has a running SessionState
    let sessionState = smGetSession(sessionId);

    if (sessionState && sessionState.client && sessionState.opencodeSession) {
      // Session is already running — just set it active and return (no restart)
      globalState.activeSessionId = sessionId;
      sessionState.userId = userId;
      sessionState.currentModel = model;
      sessionState.currentProvider = provider;

      log.info(`Session ${sessionId} already running, set as active`);
      return {
        success: true,
        sessionId,
        opencodeSessionId: sessionState.opencodeSession.id,
        opencodeProjectId: (sessionState.opencodeSession as any).projectID || null,
        mode: isSandbox ? 'sandbox' : 'opencode',
        folderPath: folderPath || null,
        resumed: true,
        message: 'Session already running, set as active',
      };
    }

    // Not running — check capacity
    if (!canCreateNewSession()) {
      return reply.code(429).send({ error: 'Maximum concurrent sessions reached. Close a session first.' });
    }

    // Create new session via SessionManager
    // Use stored sandboxPath from DB if available (preserves files for adopted sessions)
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
    });

    // Set as active
    globalState.activeSessionId = sessionId;

    // Try to resume existing OpenCode session if we have one stored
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
        // Session not found — create fresh
        log.info('OpenCode session not found, creating fresh session');
        const newSession = await createOpencodeSession(sessionState);
        opencodeSessionId = newSession.id;
        opencodeProjectId = (newSession as any).projectID || null;

        // Inject system prompt
        if (sessionState.client) {
          const systemPrompt = isSandbox
            ? generateSandboxSystemPrompt(model, provider)
            : generateSystemPrompt(folderPath!, model, provider);

          await sessionState.client.session.prompt({
            path: { id: opencodeSessionId },
            body: {
              noReply: true,
              parts: [{ type: 'text', text: systemPrompt }],
            },
          });
          log.debug(`System prompt injected (${isSandbox ? 'sandbox' : 'full'} mode)`);

          // Inject conversation history for context continuity
          if (dbSession.messages.length > 0) {
            const conversationContext = buildConversationReplay(dbSession.messages);
            await sessionState.client.session.prompt({
              path: { id: opencodeSessionId },
              body: { noReply: true, parts: [{ type: 'text', text: conversationContext }] },
            });
            log.debug(`Conversation context injected (${dbSession.messages.length} messages)`);
          }
        }

        await updateSession(sessionId, { opencodeSessionId, opencodeProjectId });
        log.debug(`Updated DB with new OpenCode session: ${opencodeSessionId}`);
      }
    } else {
      // No stored session — create new
      log.info('No stored OpenCode session, creating new');
      const newSession = await createOpencodeSession(sessionState);
      opencodeSessionId = newSession.id;
      opencodeProjectId = (newSession as any).projectID || null;

      // Inject system prompt
      if (sessionState.client) {
        const systemPrompt = isSandbox
          ? generateSandboxSystemPrompt(model, provider)
          : generateSystemPrompt(folderPath!, model, provider);

        await sessionState.client.session.prompt({
          path: { id: opencodeSessionId },
          body: {
            noReply: true,
            parts: [{ type: 'text', text: systemPrompt }],
          },
        });
        log.debug(`System prompt injected (${isSandbox ? 'sandbox' : 'full'} mode)`);

          // Inject conversation history for context continuity
          if (dbSession.messages.length > 0) {
            const conversationContext = buildConversationReplay(dbSession.messages);
            await sessionState.client.session.prompt({
              path: { id: opencodeSessionId },
              body: { noReply: true, parts: [{ type: 'text', text: conversationContext }] },
            });
            log.debug(`Conversation context injected (${dbSession.messages.length} messages)`);
          }
      }

      await updateSession(sessionId, { opencodeSessionId, opencodeProjectId });
      log.debug(`Stored new OpenCode session: ${opencodeSessionId}`);
    }

    // Start listening to events
    startEventListener(sessionState);

    log.info(`Session ${sessionId} resumed (${isSandbox ? 'sandbox' : 'folder'} mode)`);

    return {
      success: true,
      sessionId,
      opencodeSessionId,
      opencodeProjectId,
      mode: isSandbox ? 'sandbox' : 'opencode',
      folderPath: folderPath || null,
      resumed: isResumedSession,
      message: isResumedSession
        ? 'Session resumed with full OpenCode context'
        : 'Fresh OpenCode session created',
    };
  } catch (error) {
    log.error('Resume failed:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
