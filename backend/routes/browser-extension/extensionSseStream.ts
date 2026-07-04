// routes/browser-extension/extensionSseStream.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { extensionState, getSessionForUser, type ExtensionSession } from '../../services/browser-extension/extensionState.js';
import { isAllowedExtensionOrigin } from '../../config.js';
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

  // Ownership guard: never attach to or overwrite a session owned by another
  // user. getSessionForUser hides foreign sessions, so check the raw map here
  // before the placeholder .set() below can clobber a victim's live session.
  const existingSession = extensionState.sessions.get(sessionId);
  if (existingSession && existingSession.username !== username) {
    raw.writeHead(403, { 'Content-Type': 'text/plain' });
    raw.end('Forbidden');
    return;
  }

  // Only echo the request origin if it's an allowed extension origin; otherwise
  // omit ACAO rather than reflecting an arbitrary origin.
  const origin = req.headers.origin;
  const sseHeaders: Record<string, string> = {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Credentials': 'true',
  };
  if (origin && isAllowedExtensionOrigin(origin)) {
    sseHeaders['Access-Control-Allow-Origin'] = origin;
  }

  raw.writeHead(200, sseHeaders);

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
