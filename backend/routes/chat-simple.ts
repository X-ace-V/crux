// routes/chat-simple.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { chatSimpleStream } from '../services/langchain.js';
import { sendSSE } from '../services/sse.js';
import { 
  getSession, 
  createSession, 
  addMessage, 
  updateAssistantMessage,
  updateSession 
} from '../services/database.js';
import { generateTitle } from '../services/titleGenerator.js';

interface ChatSimpleBody {
  message: string;
  sessionId?: string;
}

export const chatSimpleRoute = async (
  req: FastifyRequest<{ Body: ChatSimpleBody }>,
  reply: FastifyReply
) => {
  const { message, sessionId } = req.body;

  if (!message || message.trim() === '') {
    return reply.code(400).send({ error: 'Message is required' });
  }

  if (!sessionId) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  try {
    // Get or create session
    let session = await getSession(sessionId);
    const isFirstMessage = !session || session.messages.length === 0;

    if (!session) {
      session = await createSession(sessionId, 'simple', null);
      console.log(`[SIMPLE CHAT] Created new session: ${sessionId}`);
    }

    // Store user message
    const userMessageId = `user-${Date.now()}`;
    await addMessage(sessionId, {
      id: userMessageId,
      role: 'user',
      content: message,
    });

    // Prepare assistant message
    const assistantMessageId = `assistant-${Date.now()}`;
    await addMessage(sessionId, {
      id: assistantMessageId,
      role: 'assistant',
      content: '', // Will be updated as it streams
    });

    console.log(`[SIMPLE CHAT] Processing message in session ${sessionId}`);

    let accumulatedText = '';

    // Generate title async if first message (don't block chat)
    if (isFirstMessage) {
      generateTitle(message).then(async (title) => {
        await updateSession(sessionId, { title });
        sendSSE('session_updated', { sessionId, title });
      });
    }

    await chatSimpleStream(
      sessionId,
      message,
      // onChunk
      (chunk, isFirst) => {
        accumulatedText += chunk;
        sendSSE('agent_stream', {
          id: assistantMessageId,
          sessionId,
          text: accumulatedText,
          delta: chunk,
          isNew: isFirst,
        });
      },
      // onComplete
      async () => {
        // Update stored message with final content
        await updateAssistantMessage(sessionId, assistantMessageId, accumulatedText);

        sendSSE('message_complete', {
          id: assistantMessageId,
          sessionId,
        });
      }
    );

    return { status: 'ok', sessionId };
  } catch (error) {
    console.error('[SIMPLE CHAT] Error:', error);

    sendSSE('error', {
      sessionId,
      message: (error as Error).message || 'Failed to get response',
    });

    return reply.code(500).send({
      error: (error as Error).message || 'Failed to get response',
    });
  }
};