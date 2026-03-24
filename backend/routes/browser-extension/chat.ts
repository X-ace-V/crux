// routes/browser-extension/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { agentState, type AgentMessage } from '../../services/browser-extension/agentState.js';
import { getOrCreateAgentSession, getAgentSession } from '../../services/browser-extension/agentSessionManager.js';
import { resolveCliPreference } from '../../services/browser-extension/cliPreferenceMap.js';
import { sendAgentSSE } from '../../services/browser-extension/agentSse.js';
import { hasProviderKey, getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import { resolveAgentUsername } from '../../services/browser-extension/agentState.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-CHAT');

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
}

/**
 * POST /agent/chat/:sessionId/act
 * Send a message to the browser extension's dedicated OpenCode instance.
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
  } = req.body;

  if (!instruction || instruction.trim() === '') {
    return reply.code(400).send({ error: 'instruction is required' });
  }

  const requestId = clientRequestId || crypto.randomUUID();

  // Resolve username for API key access
  const username = resolveAgentUsername();
  if (!username) {
    return reply.code(400).send({ error: 'No user with API keys found. Please add API keys in the Crux desktop app.' });
  }

  // Resolve provider and model from cliPreference
  let provider: string;
  let model: string;

  const resolved = resolveCliPreference(cliPreference, requestedModel);
  if (resolved) {
    provider = resolved.provider;
    model = resolved.model;
  } else {
    // Fallback: pick first configured provider
    const keys = getAllProviderKeys(username);
    if (keys.length === 0) {
      return reply.code(400).send({ error: 'No API keys configured. Please add API keys in the Crux desktop app.' });
    }
    provider = keys[0].id;
    model = getDefaultModelForProvider(provider) || '';
  }

  // Check API key exists
  if (!hasProviderKey(provider, username)) {
    return reply.code(400).send({
      error: `No API key for provider "${provider}". Please add it in the Crux desktop app.`,
    });
  }

  log.info(`Agent chat: session=${sessionId}, provider=${provider}, model=${model}`);

  try {
    // Get or create the browser agent session
    const agentSession = await getOrCreateAgentSession(
      sessionId,
      projectId || 'default',
      provider,
      model,
      username,
    );

    const sessionState = agentSession.opencodeState;
    if (!sessionState?.client || !sessionState.opencodeSession) {
      return reply.code(503).send({ error: 'Agent session is starting up. Please try again.' });
    }

    // Track active request
    agentSession.activeRequestId = requestId;
    agentSession.streamBuffer = '';

    // Store user message in memory
    const userMessage: AgentMessage = {
      id: `user-${Date.now()}`,
      sessionId,
      role: 'user',
      content: instruction,
      requestId,
      createdAt: new Date().toISOString(),
    };
    agentSession.messages.push(userMessage);

    // Add placeholder assistant message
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

    // Send status: running
    sendAgentSSE(sessionId, 'status', {
      sessionId,
      requestId,
      status: 'running',
    });

    // Re-authenticate provider if needed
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

    // Fire prompt (non-blocking — events stream via agentEventListener)
    sessionState.client.session
      .prompt({
        path: { id: sessionState.opencodeSession.id },
        body: {
          parts: [{ type: 'text', text: instruction }],
          model: {
            providerID: provider,
            modelID: model,
          },
        },
      })
      .catch((err: Error) => {
        log.error('Agent prompt error:', err);
        sendAgentSSE(sessionId, 'error', {
          sessionId,
          requestId,
          error: err.message,
        });
        sendAgentSSE(sessionId, 'status', {
          sessionId,
          requestId,
          status: 'error',
        });
      });

    return { requestId };
  } catch (error) {
    log.error('Agent chat error:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};

/**
 * DELETE /agent/chat/:sessionId/cancel/:requestId
 * Cancel an active request.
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

    sendAgentSSE(sessionId, 'status', {
      sessionId,
      requestId,
      status: 'cancelled',
    });

    session.activeRequestId = null;
    session.streamBuffer = '';

    return { success: true, message: 'Request cancelled' };
  } catch (error) {
    return reply.code(500).send({ error: (error as Error).message });
  }
};

/**
 * GET /agent/chat/:projectId/messages
 * Load message history for a session.
 */
export const messagesRoute = async (
  req: FastifyRequest<{ Params: { projectId: string }; Querystring: { limit?: string } }>,
  reply: FastifyReply,
) => {
  const { projectId } = req.params;
  const limit = parseInt(req.query.limit || '100', 10);

  // Find session by projectId (for now, look through all sessions)
  for (const [, session] of agentState.sessions) {
    if (session.projectId === projectId || session.id === projectId) {
      const messages = session.messages.slice(-limit);
      return { messages };
    }
  }

  return { messages: [] };
};
