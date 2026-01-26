// listeners/index.js
import { state } from '../state.js';
import { sendSSE, sendError } from '../services/sse.js';
import { handleMessagePartUpdated, handleMessageUpdated } from './messageHandlers.js';
import { handleSessionStatus, handleSessionIdle, handleSessionDiff } from './sessionHandlers.js';
import { handleQuestionAsked } from './questionHandler.js';

export const startEventListener = async () => {
  try {
    const events = await state.client.event.subscribe();
    console.log('[LISTENER] Subscribed.');

    for await (const event of events.stream) {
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
          handleSessionIdle();
          break;

        case 'session.diff':
          handleSessionDiff(properties);
          break;

        case 'question.asked':
          handleQuestionAsked(properties);
          break;

        case 'todo.updated':
          handleTodoUpdated(properties);
          break;

        case 'file.edited':
          handleFileEdited(properties);
          break;

        case 'server.connected':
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
    sendError(err.message);
  }
};

// --- Todo Updated Handler ---
function handleTodoUpdated(properties) {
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
function handleFileEdited(properties) {
  const filePath = properties.file;
  console.log(`[FILE EDITED]: ${filePath}`);

  sendSSE('file_edited', {
    path: filePath,
  });
}