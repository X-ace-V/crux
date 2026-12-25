// listeners/index.ts
import { SessionState, globalState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { handleMessagePartUpdated, handleMessageUpdated, handleSessionError, resetMessageTracking } from './messageHandlers.js';
import { handleSessionStatus, handleSessionIdle, handleSessionDiff, clearNoProgressWatchdog, isChildSessionEvent } from './sessionHandlers.js';
import { handlePermissionAsked } from './bashApproval.js';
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

export const startEventListener = async (sessionState: SessionState): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  // Prevents duplicate listeners on reconnect
  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
  }

  const abortController = new AbortController();
  sessionState.eventAbortController = abortController;

  try {
    const events = await sessionState.client.event.subscribe();
    log.info(`Subscribed for session ${sessionState.sessionId}.`);

    for await (const event of events.stream as AsyncIterable<Event>) {
      if (abortController.signal.aborted) {
        log.info(`Aborted for session ${sessionState.sessionId}`);
        break;
      }

      const { type, properties } = event;

      // A subagent's own idle/error is not the end of the turn: the parent goes on with its result.
      // Its message.updated error too: the task tool hands that error to the parent.
      const childError = type === 'message.updated' && properties.info?.error && isChildSessionEvent(properties.info, sessionState);
      if (childError || ((type === 'session.idle' || type === 'session.error') && isChildSessionEvent(properties, sessionState))) {
        log.debug(`Child session ${type} (${properties.sessionID ?? properties.info?.sessionID}) for ${sessionState.sessionId}, turn continues`);
        continue;
      }

      // Only assistant-side streaming progress clears the no-progress
      // watchdog. Events that fire within milliseconds of a prompt —
      // user-message echo, assistant placeholder `message.updated`,
      // opencode's internal `session.diff`, status pulses — would all
      // defeat the watchdog before the provider call even runs. The only
      // signals that prove tokens are actually flowing are part updates
      // tagged with the assistant role (resolved via sessionState.messageRoles)
      // plus `session.idle` for graceful end.
      const partMessageId = (properties as { part?: { messageID?: string } } | undefined)?.part?.messageID;
      const partRole = partMessageId ? sessionState.messageRoles.get(partMessageId) : undefined;
      if (
        (type === 'message.part.updated' && partRole === 'assistant') ||
        type === 'session.idle'
      ) {
        clearNoProgressWatchdog(sessionState);
      }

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
          });
          break;

        case 'session.diff':
          handleSessionDiff(properties, sessionState);
          break;

        case 'session.error':
          // opencode rejected the turn (model can't do function calling, is
          // deprecated, provider auth failed, …). It carries the real reason but
          // never fires session.idle, so clear the watchdog, relay the message,
          // and force a graceful idle — otherwise the UI hangs until the 60s
          // NO_PROGRESS timeout surfaces a misleading "model exhausted" banner.
          clearNoProgressWatchdog(sessionState);
          handleSessionError(properties, sessionState);
          handleSessionIdle(sessionState).catch((err) => {
            log.error('Session idle after error failed:', err);
          });
          break;

        case 'permission.asked':
          // Bash approval gate (desktop/overlay only). Fire-and-forget: the
          // handler awaits the user's Allow/Deny then replies to opencode.
          handlePermissionAsked(properties as any, sessionState).catch((err) => {
            log.error('Permission handling error:', err);
          });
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
  }
};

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

function handleFileEdited(properties: FileEditedProperties, sessionState: SessionState): void {
  const filePath = properties.file;
  log.debug(`File edited: ${filePath}`);

  sendSSE('file_edited', {
    path: filePath,
    sessionId: sessionState.sessionId,
  });
}
