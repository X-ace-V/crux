// services/browser-extension/agentEventListener.ts
// Subscribes to OpenCode SDK events and translates them to the extension's SSE format

import type { SessionState } from '../../state.js';
import { agentState, type AgentSession } from './agentState.js';
import { sendAgentSSE } from './agentSse.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-EVT');

interface Event {
  type: string;
  properties: Record<string, any>;
}

/**
 * Start the event listener for a browser extension agent session.
 * Translates OpenCode SDK events into the extension's expected SSE format.
 */
export const startAgentEventListener = async (
  agentSession: AgentSession,
  sessionState: SessionState,
): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  // Abort any previous listener
  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
  }

  const abortController = new AbortController();
  sessionState.eventAbortController = abortController;

  const sessionId = agentSession.id;

  try {
    const events = await sessionState.client.event.subscribe();
    log.info(`Agent event listener started for session ${sessionId}`);

    for await (const event of events.stream as AsyncIterable<Event>) {
      if (abortController.signal.aborted) break;

      const { type, properties } = event;

      switch (type) {
        case 'message.part.updated':
          handlePartUpdated(properties, agentSession);
          break;

        case 'message.updated':
          handleMessageUpdated(properties, agentSession);
          break;

        case 'session.idle':
          handleSessionIdle(agentSession);
          break;

        case 'message.part.delta':
        case 'server.heartbeat':
          // Ignored
          break;

        default:
          break;
      }
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      log.info(`Agent listener cleanly stopped for session ${sessionId}`);
      return;
    }
    log.error(`Agent listener crash for session ${sessionId}:`, err);
    sendAgentSSE(sessionId, 'error', {
      sessionId,
      error: (err as Error).message,
    });
  }
};

/**
 * Handle message.part.updated — translate to extension's "message" SSE event
 */
function handlePartUpdated(properties: Record<string, any>, agentSession: AgentSession): void {
  const part = properties.part;
  if (!part) return;

  const sessionId = agentSession.id;
  const requestId = agentSession.activeRequestId;

  // TEXT — streaming assistant response
  if (part.type === 'text' && part.text) {
    // part.text is the FULL accumulated text, not a delta
    agentSession.streamBuffer = part.text;

    // Update last assistant message in memory
    const lastMsg = agentSession.messages[agentSession.messages.length - 1];
    if (lastMsg && lastMsg.role === 'assistant') {
      lastMsg.content = part.text;
      lastMsg.isStreaming = true;
    }

    log.debug(`Text event: ${part.text.substring(0, 80)}...`);

    sendAgentSSE(sessionId, 'message', {
      id: part.messageID || part.id,
      sessionId,
      role: 'assistant',
      content: part.text,
      messageType: 'chat',
      requestId,
      isStreaming: true,
      isFinal: false,
      createdAt: new Date().toISOString(),
    });
  }

  // TOOL — browser tool call in progress
  else if (part.type === 'tool') {
    const toolName: string = part.tool || '';
    const status = part.state?.status || 'pending';
    const input = part.state?.input || {};
    const output = part.state?.output || {};
    const title = part.state?.title || toolName;

    log.debug(`Tool event: ${toolName} — ${status}`);

    // Build a human-readable content string for tool calls
    let content: string;
    if (status === 'running' || status === 'pending') {
      content = `Using tool: ${title}...`;
    } else if (status === 'completed') {
      const outputText = typeof output === 'string' ? output : JSON.stringify(output);
      content = `Tool ${title} completed.`;
    } else if (status === 'error') {
      content = `Tool ${title} failed.`;
    } else {
      content = `Tool: ${title} (${status})`;
    }

    sendAgentSSE(sessionId, 'message', {
      id: part.id || `tool-${Date.now()}`,
      sessionId,
      role: 'assistant',
      content,
      messageType: 'tool_use',
      requestId,
      isStreaming: status === 'running' || status === 'pending',
      isFinal: false,
      metadata: {
        tool: toolName,
        status,
        input,
        output: status === 'completed' ? output : undefined,
        title,
      },
      createdAt: new Date().toISOString(),
    });
  }

  // REASONING — send full reasoning text so extension can parse labels
  else if (part.type === 'reasoning' && part.text) {
    log.debug(`Reasoning event: ${part.text.substring(0, 80)}...`);

    sendAgentSSE(sessionId, 'reasoning', {
      id: part.id || `reasoning-${Date.now()}`,
      sessionId,
      requestId,
      text: part.text,
    });
  }
}

/**
 * Handle message.updated — message completed
 */
function handleMessageUpdated(properties: Record<string, any>, agentSession: AgentSession): void {
  const info = properties.info;
  if (!info) return;

  const sessionId = agentSession.id;
  const requestId = agentSession.activeRequestId;

  // Only handle assistant message completion
  if (info.role === 'assistant' && info.time?.completed) {
    const finalContent = agentSession.streamBuffer;
    log.info(`Message complete: ${finalContent.substring(0, 80)}...`);

    // Update in-memory state
    const lastMsg = agentSession.messages[agentSession.messages.length - 1];
    if (lastMsg && lastMsg.role === 'assistant') {
      lastMsg.isStreaming = false;
      lastMsg.isFinal = true;
      lastMsg.content = finalContent;
    }

    // If no streaming events fired (response came all at once), send the content now
    if (finalContent) {
      sendAgentSSE(sessionId, 'message', {
        id: info.id || `msg-${Date.now()}`,
        sessionId,
        role: 'assistant',
        content: finalContent,
        messageType: 'chat',
        requestId,
        isStreaming: false,
        isFinal: true,
        createdAt: new Date().toISOString(),
      });
    }

    // Send usage data — extension expects specific fields with .toFixed() calls
    const tokens = info.tokens as any;
    sendAgentSSE(sessionId, 'usage', {
      sessionId,
      inputTokens: tokens?.input || 0,
      outputTokens: tokens?.output || 0,
      totalCostUsd: info.cost || 0,
      durationMs: 0,
      numTurns: 1,
    });
  }
}

/**
 * Handle session.idle — all work complete
 */
function handleSessionIdle(agentSession: AgentSession): void {
  const sessionId = agentSession.id;
  const requestId = agentSession.activeRequestId;

  log.info(`Agent session idle: ${sessionId}`);

  // Send status to mark the request as done (not the session)
  // The extension uses this to stop the "Working..." spinner
  if (requestId) {
    sendAgentSSE(sessionId, 'status', {
      sessionId,
      requestId,
      status: 'completed',
    });
  }

  // Reset state for next request (but keep session alive)
  agentSession.activeRequestId = null;
  agentSession.streamBuffer = '';
}
