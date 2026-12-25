// routes/browser-extension/extensionChat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { type ExtensionMessage, getSessionForUser, getUserSessions } from '../../services/browser-extension/extensionState.js';
import { getOrCreateExtensionSession, getExtensionSession, restoreExtensionSession } from '../../services/browser-extension/extensionSessionManager.js';
import { applyProviderKey } from '../../services/session/providerKeys.js';
import { resolveCliPreference } from '../../services/browser-extension/cliPreferenceMap.js';
import { sendExtensionSse } from '../../services/browser-extension/extensionSse.js';
import { hasProviderKey, getAllProviderKeys, getProviderKey } from '../../services/storage/apiKeys.js';
import { getDefaultModelForProvider, getDynamicDefaults, NO_CHAT_PROVIDER_HELP } from '../../config/modelConfig.js';
import { getOpencodeFreeModels } from '../models.js';
import { formatTurnError } from '../../channels/channelRouter.js';
import {
  saveMessage,
  saveSession,
  updateSessionTitle,
} from '../../services/browser-extension/extensionDb.js';
import { generateTitle } from '../../services/ai/titleGenerator.js';
import { getImageAsBase64 } from '../upload.js';
import type { ChatImage } from '../../types/routes.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import {
  acquireBrowserControl,
  getBrowserBusyPayload,
  releaseBrowserControl,
} from '../../services/mcp/browserControlLock.js';

const log = createLogger('EXT-CHAT');


interface ActBody {
  instruction: string;
  requestId?: string;
  cliPreference?: string;
  model?: string;
  projectId?: string;
  projectRoot?: string;
  dbSessionId?: string;
  displayText?: string;
  clientMeta?: any;
  attachments?: any[];
  images?: ChatImage[];
}

// Same precedence as the channels: an explicit choice wins, then a saved chat key, then the first keyless Free model.
export const resolveExtensionChat = async (
  username: string,
  cliPreference?: string,
  requestedModel?: string,
): Promise<{ provider: string; model: string } | { error: string }> => {
  const freeModels = await getOpencodeFreeModels(username);
  const resolved = resolveCliPreference(cliPreference, requestedModel)
    ?? getDynamicDefaults(() => getAllProviderKeys(username), freeModels);
  const { provider } = resolved;
  const model = resolved.model || (provider === 'opencode' ? freeModels[0] : provider && getDefaultModelForProvider(provider));
  if (!provider || !model) return { error: NO_CHAT_PROVIDER_HELP };
  if (!hasProviderKey(provider, username) && !(provider === 'opencode' && freeModels.includes(model))) {
    return { error: `No API key for provider "${provider}". Please add it in the Crux desktop app.` };
  }
  return { provider, model };
};

// POST /agent/chat/:sessionId/act
export const actRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string }; Body: ActBody }>,
  reply: FastifyReply,
) => {
  const { sessionId } = req.params;
  const {
    instruction,
    requestId: clientRequestId,
    cliPreference,
    model: requestedModel,
    projectId,
    images,
  } = req.body;

  if (!instruction || instruction.trim() === '') {
    return reply.code(400).send({ error: 'instruction is required' });
  }

  const username = (req as any).authUser?.slug;
  const userId   = (req as any).authUser?.id ?? null;
  if (!username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  const requestId = clientRequestId || crypto.randomUUID();

  const chat = await resolveExtensionChat(username, cliPreference, requestedModel);
  if ('error' in chat) return reply.code(400).send({ error: chat.error });
  const { provider, model } = chat;

  log.debug(`Extension chat: session=${sessionId}, provider=${provider}, model=${model}`);

  let browserControlAcquired = false;

  try {
    const extensionSession = await getOrCreateExtensionSession(
      sessionId,
      projectId || 'default',
      provider,
      model,
      username,
      userId,
    );

    // Tag username + userId on session for downstream persistence
    extensionSession.username = username;
    if (userId && !extensionSession.userId) extensionSession.userId = userId;

    const sessionState = extensionSession.opencodeState;
    if (!sessionState?.client || !sessionState.opencodeSession) {
      return reply.code(503).send({ error: 'Extension session is starting up. Please try again.' });
    }

    const lock = acquireBrowserControl({
      owner: 'extension',
      sessionId,
      requestId,
      label: 'Chrome extension',
    });
    if (!lock.ok) {
      return reply.code(409).send(getBrowserBusyPayload(lock));
    }
    browserControlAcquired = true;

    extensionSession.activeRequestId = requestId;
    extensionSession.streamBuffer = '';

    const isFirstMessage = extensionSession.messages.filter(message => message.role === 'user').length === 0;

    // Persist session to DB FIRST (so FK constraint is satisfied for messages)
    saveSession(username, {
      id: extensionSession.id,
      projectId: extensionSession.projectId,
      title: extensionSession.title,
      opencodeSessionId: extensionSession.opencodeState?.opencodeSession?.id || null,
      engineName: extensionSession.engineName,
      model: extensionSession.model,
      provider: extensionSession.provider,
      createdAt: extensionSession.createdAt,
      updatedAt: new Date().toISOString(),
    });

    const userMessage: ExtensionMessage = {
      id: `user-${Date.now()}`,
      sessionId,
      role: 'user',
      content: instruction,
      requestId,
      createdAt: new Date().toISOString(),
    };
    extensionSession.messages.push(userMessage);

    // Persist user message to DB (store image IDs in metadata)
    saveMessage(username, {
      id: userMessage.id,
      sessionId,
      role: 'user',
      content: instruction,
      messageType: 'chat',
      requestId,
      metadata: images && images.length > 0 ? JSON.stringify({ images }) : null,
      isFinal: true,
      createdAt: userMessage.createdAt,
    });

    const assistantMessage: ExtensionMessage = {
      id: `assistant-${Date.now()}`,
      sessionId,
      role: 'assistant',
      content: '',
      requestId,
      isStreaming: true,
      isFinal: false,
      createdAt: new Date().toISOString(),
    };
    extensionSession.messages.push(assistantMessage);

    extensionSession.currentAssistantMessageId = assistantMessage.id;

    // Persist assistant placeholder to DB (so parts can reference it)
    saveMessage(username, {
      id: assistantMessage.id,
      sessionId,
      role: 'assistant',
      content: '',
      messageType: 'chat',
      requestId,
      metadata: null,
      isFinal: false,
      createdAt: assistantMessage.createdAt,
    });

    sendExtensionSse(sessionId, 'status', { sessionId, requestId, status: 'running' });

    // A key saved after this server started needs an instance reset to load (no-op once live).
    const providerKey = getProviderKey(provider, username);
    if (providerKey) await applyProviderKey(sessionState, provider, providerKey, () => restoreExtensionSession(extensionSession));

    // Build prompt parts — images first (as base64 data URLs), then text
    const promptParts: any[] = [];
    if (images && images.length > 0) {
      for (const img of images) {
        const imageData = await getImageAsBase64(img.id, username);
        if (imageData) {
          promptParts.push({
            type: 'file',
            url: `data:${imageData.mimeType};base64,${imageData.data}`,
            mime: imageData.mimeType,
            name: img.name,
          });
        }
      }
    }
    promptParts.push({ type: 'text', text: instruction });

    // Fire prompt (non-blocking) with retry for transient fetch failures.
    // Retries are only worthwhile while the session is still alive — if the opencode
    // process was intentionally killed (session rotation in extensionSessionManager),
    // the port stays dead and more retries just delay the error surfacing.
    const firePrompt = async (retries = 2) => {
      for (let attempt = 0; attempt <= retries; attempt++) {
        if (sessionState.isShuttingDown || !sessionState.serverProcess) {
          log.info(`Skipping prompt dispatch - session ${sessionId} was torn down before request could start`);
          releaseBrowserControl('extension', sessionId, requestId);
          return;
        }
        try {
          await sessionState.client!.session.prompt({
            path: { id: sessionState.opencodeSession!.id },
            body: {
              parts: promptParts,
              model: { providerID: provider, modelID: model },
            },
          });
          return;
        } catch (err: any) {
          if (sessionState.isShuttingDown || !sessionState.serverProcess) {
            log.info(`Prompt aborted - session ${sessionId} shut down mid-request`);
            releaseBrowserControl('extension', sessionId, requestId);
            return;
          }
          const isTransient = err?.message?.includes('fetch failed') || err?.cause?.code === 'ECONNREFUSED';
          if (isTransient && attempt < retries) {
            log.warn(`Prompt fetch failed (attempt ${attempt + 1}/${retries + 1}), retrying in ${(attempt + 1) * 500}ms...`);
            await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 500));
            continue;
          }
          log.error('Extension prompt error:', err);
          if (extensionSession.activeRequestId !== requestId) return; // the listener already reported this turn
          extensionSession.activeRequestId = null; // so a session.error for the same failure stays quiet
          sendExtensionSse(sessionId, 'error', { sessionId, requestId, error: formatTurnError(String(err?.message ?? err), provider, username) });
          sendExtensionSse(sessionId, 'status', { sessionId, requestId, status: 'error' });
          releaseBrowserControl('extension', sessionId, requestId);
        }
      }
    };
    firePrompt();

    if (isFirstMessage) {
      generateTitle(instruction, username, provider)
        .then((title) => {
          extensionSession.title = title;
          updateSessionTitle(username, sessionId, title);
          sendExtensionSse(sessionId, 'session_updated', { sessionId, title });
          log.info(`Title generated for ${sessionId}: "${title}"`);
        })
        .catch((err: unknown) => {
          log.warn(`Title generation failed: ${errMsg(err)}`);
        });
    }

    return { requestId };
  } catch (error: unknown) {
    if (browserControlAcquired) {
      releaseBrowserControl('extension', sessionId, requestId);
    }
    const msg = errMsg(error);
    log.error(`Extension chat error: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};

// DELETE /agent/chat/:sessionId/cancel/:requestId
export const cancelRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string; requestId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId, requestId } = req.params;
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  log.info(`Cancel request: session=${sessionId}, requestId=${requestId}`);

  const extensionSession = getSessionForUser(sessionId, username);
  if (!extensionSession?.opencodeState?.client || !extensionSession.opencodeState.opencodeSession) {
    log.warn(`Cancel: session ${sessionId} not found for user ${username}`);
    return reply.code(404).send({ error: 'Session not found' });
  }

  try {
    // OpenCode's abort is idempotent but sometimes one call isn't enough to
    // unwind a turn mid-tool — the in-flight tool call completes, then the
    // loop re-enters and might pick up another. We call abort twice with a
    // short gap: first abort stops the current turn dispatch, second catches
    // any new turn the loop might have started in the interim.
    await extensionSession.opencodeState.client.session.abort({
      path: { id: extensionSession.opencodeState.opencodeSession.id },
    });
    // Give the loop ~150ms to unwind, then abort again for safety.
    await new Promise((resolve) => setTimeout(resolve, 150));
    try {
      await extensionSession.opencodeState.client.session.abort({
        path: { id: extensionSession.opencodeState.opencodeSession.id },
      });
    } catch { /* second abort is best-effort */ }

    sendExtensionSse(sessionId, 'status', { sessionId, requestId, status: 'cancelled' });
    extensionSession.activeRequestId = null;
    extensionSession.streamBuffer = '';
    releaseBrowserControl('extension', sessionId, requestId);

    log.info(`Cancel complete: session=${sessionId}`);
    return { success: true, message: 'Request cancelled' };
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.error(`Cancel failed for session ${sessionId}: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};

// GET /agent/chat/:projectId/messages
export const messagesRoute = async (
  req: FastifyRequest<{ Params: { projectId: string }; Querystring: { limit?: string } }>,
  _reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return { messages: [] };

  const { projectId } = req.params;
  const limit = parseInt(req.query.limit || '100', 10);

  for (const extensionSession of getUserSessions(username)) {
    if (extensionSession.projectId === projectId || extensionSession.id === projectId) {
      return { messages: extensionSession.messages.slice(-limit) };
    }
  }

  return { messages: [] };
};
