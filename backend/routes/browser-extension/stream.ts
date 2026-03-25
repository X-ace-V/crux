// routes/browser-extension/stream.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { agentState } from '../../services/browser-extension/agentState.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-STREAM');

/**
 * GET /agent/chat/:sessionId/stream
 * Per-session SSE endpoint for the browser extension.
 * Sends unnamed events (no `event:` prefix) with {type, data} wrapper.
 */
export const streamRoute = (
  req: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
): void => {
  const { sessionId } = req.params;

  // CRITICAL: Tell Fastify we're handling the response ourselves
  reply.hijack();

  const { raw } = reply;
  const origin = req.headers.origin || '*';

  raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
  });

  // Register in per-session SSE client set
  // Create a placeholder session entry if it doesn't exist yet
  // (the extension connects SSE before sending the first message)
  let session = agentState.sessions.get(sessionId);
  if (!session) {
    // Create a minimal placeholder — will be fully populated on first /act call
    session = {
      id: sessionId,
      projectId: '',
      name: 'Browser Session',
      title: null,
      engineName: '',
      provider: '',
      model: '',
      username: '',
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
    agentState.sessions.set(sessionId, session);
  }

  session.sseClients.add(raw);
  log.info(`Extension SSE connected for session ${sessionId} (${session.sseClients.size} clients)`);

  // Send connected event
  const connectPayload = `data: ${JSON.stringify({
    type: 'connected',
    data: { sessionId },
  })}\n\n`;
  raw.write(connectPayload);

  // Cleanup on disconnect
  req.raw.on('close', () => {
    const s = agentState.sessions.get(sessionId);
    if (s) {
      s.sseClients.delete(raw);
      log.info(`Extension SSE disconnected for session ${sessionId} (${s.sseClients.size} clients)`);
    }
  });
};
