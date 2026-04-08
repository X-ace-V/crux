// routes/browser-extension/extensionSseStream.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { extensionState, getSessionForUser, type ExtensionSession } from '../../services/browser-extension/extensionState.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EXT-STREAM');

// GET /agent/chat/:sessionId/stream — per-session SSE, unnamed events with {type, data} wrapper
export const streamRoute = (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
): void => {
  const { sessionId } = req.params;
  const username = (req as any).authUser?.slug;

  // CRITICAL: Tell Fastify we're handling the response ourselves
  reply.hijack();

  const { raw } = reply;

  if (!username) {
    raw.writeHead(401, { 'Content-Type': 'text/plain' });
    raw.end('Authentication required');
    return;
  }
  const origin = req.headers.origin || '*';

  raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
  });

  let extensionSession = getSessionForUser(sessionId, username);
  if (!extensionSession) {
    // Create a placeholder owned by this user — will be populated when act is called
    const userId = (req as any).authUser?.id ?? null;
    const placeholderSession: ExtensionSession = {
      id: sessionId,
      projectId: '',
      name: 'Browser Session',
      title: null,
      engineName: '',
      provider: '',
      model: '',
      username,
      userId,
      opencodeState: null,
      messages: [],
      sseClients: new Set(),
      activeRequestId: null,
      currentAssistantMessageId: null,
      sdkToDbMessageId: new Map(),
      streamBuffer: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    extensionState.sessions.set(sessionId, placeholderSession);
    extensionSession = placeholderSession;
  }

  extensionSession.sseClients.add(raw);
  log.info(`Extension SSE connected for session ${sessionId} (${extensionSession.sseClients.size} clients)`);

  const connectPayload = `data: ${JSON.stringify({
    type: 'connected',
    data: { sessionId },
  })}\n\n`;
  raw.write(connectPayload);

  req.raw.on('close', () => {
    const extensionSession = getSessionForUser(sessionId, username);
    if (extensionSession) {
      extensionSession.sseClients.delete(raw);
      log.info(`Extension SSE disconnected for session ${sessionId} (${extensionSession.sseClients.size} clients)`);
    }
  });
};
