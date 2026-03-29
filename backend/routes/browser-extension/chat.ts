// routes/browser-extension/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { agentState, type AgentMessage } from '../../services/browser-extension/agentState.js';
import { getOrCreateAgentSession, getAgentSession } from '../../services/browser-extension/agentSessionManager.js';
import { resolveCliPreference } from '../../services/browser-extension/cliPreferenceMap.js';
import { sendAgentSSE } from '../../services/browser-extension/agentSse.js';
import { hasProviderKey, getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import {
  saveMessage,
  saveSession,
  updateSessionTitle,
  touchSession,
} from '../../services/browser-extension/extensionDb.js';
import { generateTitle } from '../../services/ai/titleGenerator.js';
import { getImageAsBase64 } from '../upload.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-CHAT');

interface ChatImage {
  id: string;
  name?: string;
}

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

/**
 * POST /agent/chat/:sessionId/act
 */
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

  // Use authenticated user slug
  const username = (req as any).authUser?.slug;
  if (!username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  const requestId = clientRequestId || crypto.randomUUID();

  // Resolve provider and model
  let provider: string;
  let model: string;

  const resolved = resolveCliPreference(cliPreference, requestedModel);
  if (resolved) {
    provider = resolved.provider;
    model = resolved.model;
  } else {
    const keys = getAllProviderKeys(username);
    if (keys.length === 0) {
      return reply.code(400).send({ error: 'No API keys configured. Please add API keys in the Crux desktop app.' });
    }
    provider = keys[0].id;
    model = getDefaultModelForProvider(provider) || '';
  }

  if (!hasProviderKey(provider, username)) {
    return reply.code(400).send({
      error: `No API key for provider "${provider}". Please add it in the Crux desktop app.`,
    });
  }

  log.info(`Agent chat: session=${sessionId}, provider=${provider}, model=${model}, user=${username}`);

  try {
    const agentSession = await getOrCreateAgentSession(
      sessionId,
      projectId || 'default',
      provider,
      model,
      username,
    );

    // Tag username on session for downstream persistence
    agentSession.username = username;

    const sessionState = agentSession.opencodeState;
    if (!sessionState?.client || !sessionState.opencodeSession) {
      return reply.code(503).send({ error: 'Agent session is starting up. Please try again.' });
    }

    agentSession.activeRequestId = requestId;
    agentSession.streamBuffer = '';

    // Determine if this is the first user message (for title generation)
    const isFirstMessage = agentSession.messages.filter(m => m.role === 'user').length === 0;

    // Persist session to DB FIRST (so FK constraint is satisfied for messages)
    saveSession(username, {
      id: agentSession.id,
      projectId: agentSession.projectId,
      title: agentSession.title,
      opencodeSessionId: agentSession.opencodeState?.opencodeSession?.id || null,
      engineName: agentSession.engineName,
      model: agentSession.model,
      provider: agentSession.provider,
      createdAt: agentSession.createdAt,
      updatedAt: new Date().toISOString(),
    });

    // Store user message
    const userMessage: AgentMessage = {
      id: `user-${Date.now()}`,
      sessionId,
      role: 'user',
      content: instruction,
      requestId,
      createdAt: new Date().toISOString(),
    };
    agentSession.messages.push(userMessage);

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

    // Placeholder assistant message
    const assistantMessage: AgentMessage = {
      id: `assistant-${Date.now()}`,
      sessionId,
      role: 'assistant',
      content: '',
      requestId,
      isStreaming: true,
      isFinal: false,
      createdAt: new Date().toISOString(),
    };
    agentSession.messages.push(assistantMessage);

    // Track the current assistant message ID (stable reference for event listener)
    agentSession.currentAssistantMessageId = assistantMessage.id;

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

    // Send status
    sendAgentSSE(sessionId, 'status', { sessionId, requestId, status: 'running' });

    // Re-authenticate provider
    const { authenticate } = await import('../../services/session/opencode.js');
    const { getProviderKey } = await import('../../services/storage/apiKeys.js');
    const providerKey = getProviderKey(provider, username);
    if (providerKey) {
      try {
        await authenticate(sessionState, provider, providerKey);
      } catch (err) {
        log.warn(`Re-auth failed for ${provider}:`, (err as Error).message);
      }
    }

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

    // Fire prompt (non-blocking) with retry for transient fetch failures
    const firePrompt = async (retries = 2) => {
      for (let attempt = 0; attempt <= retries; attempt++) {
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
          const isTransient = err?.message?.includes('fetch failed') || err?.cause?.code === 'ECONNREFUSED';
          if (isTransient && attempt < retries) {
            log.warn(`Prompt fetch failed (attempt ${attempt + 1}/${retries + 1}), retrying in ${(attempt + 1) * 500}ms...`);
            await new Promise(r => setTimeout(r, (attempt + 1) * 500));
            continue;
          }
          log.error('Agent prompt error:', err);
          sendAgentSSE(sessionId, 'error', { sessionId, requestId, error: err.message });
          sendAgentSSE(sessionId, 'status', { sessionId, requestId, status: 'error' });
        }
      }
    };
    firePrompt();

    // Title generation on first message (async, non-blocking)
    if (isFirstMessage) {
      generateTitle(instruction, username, provider, model)
        .then((title) => {
          agentSession.title = title;
          updateSessionTitle(username, sessionId, title);
          sendAgentSSE(sessionId, 'session_updated', { sessionId, title });
          log.info(`Title generated for ${sessionId}: "${title}"`);
        })
        .catch((err) => {
          log.warn('Title generation failed:', (err as Error).message);
        });
    }

    return { requestId };
  } catch (error) {
    log.error('Agent chat error:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};

/**
 * DELETE /agent/chat/:sessionId/cancel/:requestId
 */
export const cancelRoute = async (
  req: FastifyRequest<{ Params: { sessionId: string; requestId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId, requestId } = req.params;

  const session = getAgentSession(sessionId);
  if (!session?.opencodeState?.client || !session.opencodeState.opencodeSession) {
    return reply.code(404).send({ error: 'Session not found' });
  }

  try {
    await session.opencodeState.client.session.abort({
      path: { id: session.opencodeState.opencodeSession.id },
    });

    sendAgentSSE(sessionId, 'status', { sessionId, requestId, status: 'cancelled' });
    session.activeRequestId = null;
    session.streamBuffer = '';

    return { success: true, message: 'Request cancelled' };
  } catch (error) {
    return reply.code(500).send({ error: (error as Error).message });
  }
};

/**
 * GET /agent/chat/:projectId/messages
 */
export const messagesRoute = async (
  req: FastifyRequest<{ Params: { projectId: string }; Querystring: { limit?: string } }>,
  _reply: FastifyReply,
) => {
  const { projectId } = req.params;
  const limit = parseInt(req.query.limit || '100', 10);

  for (const [, session] of agentState.sessions) {
    if (session.projectId === projectId || session.id === projectId) {
      return { messages: session.messages.slice(-limit) };
    }
  }

  return { messages: [] };
};
