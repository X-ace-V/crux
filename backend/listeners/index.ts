// listeners/index.ts
import { state } from '../state.js';
import { sendSSE, sendError } from '../services/sse.js';
import { handleMessagePartUpdated, handleMessageUpdated, resetMessageTracking } from './messageHandlers.js';
import { handleSessionStatus, handleSessionIdle, handleSessionDiff } from './sessionHandlers.js';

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

export const startEventListener = async (): Promise<void> => {
  if (!state.client) throw new Error('Client not initialized');

  try {
    const events = await state.client.event.subscribe();
    console.log('[LISTENER] Subscribed.');

    for await (const event of events.stream as AsyncIterable<Event>) {
      const { type, properties } = event;

      switch (type) {
        case 'message.part.updated':
          handleMessagePartUpdated(properties);
          break;

        case 'message.updated':
          handleMessageUpdated(properties);
          break;

        case 'session.status':
          handleSessionStatus(properties);
          break;

        case 'session.idle':
          handleSessionIdle().catch((err) => {
            console.error('[SESSION IDLE ERROR]', err);
            sendError(err.message);
          });
          break;

        case 'session.diff':
          handleSessionDiff(properties);
          break;

        case 'todo.updated':
          handleTodoUpdated(properties);
          break;

        case 'file.edited':
          handleFileEdited(properties);
          break;

        case 'server.connected':
          resetMessageTracking();
          sendSSE('system', { message: 'OpenCode server connected' });
          break;

        case 'server.heartbeat':
          // Ignore
          break;

        default:
          if (!type.startsWith('session.') && !type.startsWith('server.')) {
            console.log(`[UNHANDLED]: ${type}`, properties);
          }
      }
    }
  } catch (err) {
    console.error('[LISTENER CRASH]', err);
    sendError((err as Error).message);
  }
};

// --- Todo Updated Handler ---
function handleTodoUpdated(properties: TodoUpdatedProperties): void {
  const todos = properties.todos || [];
  console.log(`[TODO UPDATED]: ${todos.length} items`);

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
function handleFileEdited(properties: FileEditedProperties): void {
  const filePath = properties.file;
  console.log(`[FILE EDITED]: ${filePath}`);

  sendSSE('file_edited', {
    path: filePath,
  });
}