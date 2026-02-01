// routes/chat-simple.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { chatSimpleStream } from '../services/langchain.js';
import { sendSSE } from '../services/sse.js';

interface ChatSimpleBody {
  message: string;
  sessionId?: string;
}

export const chatSimpleRoute = async (
  req: FastifyRequest<{ Body: ChatSimpleBody }>,
  reply: FastifyReply
) => {
  const { message, sessionId = 'default' } = req.body;

  if (!message || message.trim() === '') {
    return reply.code(400).send({ error: 'Message is required' });
  }

  const messageId = `simple-${Date.now()}`;

  try {
    console.log(`[SIMPLE CHAT] Message from session ${sessionId}`);

    let accumulatedText = '';

    await chatSimpleStream(
      sessionId,
      message,
      // onChunk - accumulate and send full text (like OpenCode does)
      (chunk, isFirst) => {
        accumulatedText += chunk;
        sendSSE('agent_stream', {
          id: messageId,
          text: accumulatedText,
          isNew: isFirst,
        });
      },
      // onComplete
      () => {
        sendSSE('message_complete', {
          id: messageId,
        });
      }
    );

    return { status: 'ok' };
  } catch (error) {
    console.error('[SIMPLE CHAT] Error:', error);
    
    sendSSE('error', { 
      message: (error as Error).message || 'Failed to get response' 
    });

    return reply.code(500).send({ 
      error: (error as Error).message || 'Failed to get response' 
    });
  }
};