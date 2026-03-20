// listeners/index.ts
import { SessionState, globalState } from '../state.js';
import { sendSSE, sendError } from '../services/sse.js';
import { handleMessagePartUpdated, handleMessageUpdated, resetMessageTracking } from './messageHandlers.js';
import { handleSessionStatus, handleSessionIdle, handleSessionDiff } from './sessionHandlers.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LISTENER');

interface EventProperties {
  [key: string]: any;
}

interface Event {
  type: string;
  properties: EventProperties;
}

interface TodoItem {
  id: string;
  content: string;
  status: string;
  priority?: string;
}

interface TodoUpdatedProperties {
  sessionID?: string;
  todos?: TodoItem[];
}

interface FileEditedProperties {
  file?: string;
}

/**
 * Start event listener for a specific session.
 * Uses the session's client and stores the abort controller on the session.
 */
export const startEventListener = async (sessionState: SessionState): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  // Abort any previous listener for this session
  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
  }

  const abortController = new AbortController();
  sessionState.eventAbortController = abortController;

  try {
    const events = await sessionState.client.event.subscribe();
    log.info(`Subscribed for session ${sessionState.sessionId}.`);

    for await (const event of events.stream as AsyncIterable<Event>) {
      // Check if aborted
      if (abortController.signal.aborted) {
        log.info(`Aborted for session ${sessionState.sessionId}`);
        break;
      }

      const { type, properties } = event;

      switch (type) {
        case 'message.part.updated':
          handleMessagePartUpdated(properties, sessionState);
          break;

        case 'message.updated':
          handleMessageUpdated(properties, sessionState);
          break;

        case 'session.status':
          handleSessionStatus(properties, sessionState);
          break;

        case 'session.idle':
          handleSessionIdle(sessionState).catch((err) => {
            log.error('Session idle error:', err);
            sendError(err.message);
          });
          break;

        case 'session.diff':
          handleSessionDiff(properties, sessionState);
          break;

        case 'todo.updated':
          handleTodoUpdated(properties);
          break;

        case 'file.edited':
          handleFileEdited(properties, sessionState);
          break;

        case 'server.connected':
          resetMessageTracking(sessionState);
          sendSSE('system', { message: 'OpenCode server connected', sessionId: sessionState.sessionId });
          break;

        case 'message.part.delta':
        case 'server.heartbeat':
          // Ignore — deltas are handled via message.part.updated which has the full accumulated text
          break;

        default:
          if (!type.startsWith('session.') && !type.startsWith('server.')) {
            log.debug(`Unhandled event: ${type}`, properties);
          }
      }
    }
  } catch (err) {
    // Don't log abort errors as crashes
    if (abortController.signal.aborted) {
      log.info(`Cleanly stopped for session ${sessionState.sessionId}`);
      return;
    }
    log.error(`Crash for session ${sessionState.sessionId}:`, err);
    sendError((err as Error).message);
  }
};

// --- Todo Updated Handler ---
function handleTodoUpdated(properties: TodoUpdatedProperties): void {
  const todos = properties.todos || [];
  log.debug(`Todo updated: ${todos.length} items`);

  sendSSE('todo_updated', {
    sessionId: properties.sessionID,
    todos: todos.map((todo) => ({
      id: todo.id,
      content: todo.content,
      status: todo.status,
      priority: todo.priority,
    })),
  });
}

// --- File Edited Handler ---
function handleFileEdited(properties: FileEditedProperties, sessionState: SessionState): void {
  const filePath = properties.file;
  log.debug(`File edited: ${filePath}`);

  sendSSE('file_edited', {
    path: filePath,
    sessionId: sessionState.sessionId,
  });
}
