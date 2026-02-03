// routes/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import {
  getSession,
  addMessage,
  updateAssistantMessage,
  updateSession,
} from '../services/database.js';
import { generateTitle } from '../services/titleGenerator.js';

interface ChatBody {
  message: string;
  agent?: string;
  model?: string;
  provider?: string;
  sessionId: string; 
}

export const chatRoute = async (req: FastifyRequest<{ Body: ChatBody }>, reply: FastifyReply) => {
  const { message, sessionId, agent = 'build', model = 'gemini-2.5-flash', provider = 'google' } = req.body;

  if (!state.client || !state.session?.id) {
    return reply.code(400).send({ error: 'OpenCode session not initialized' });
  }

  if (!sessionId) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  try {
    // Get our session and check if first message
    const session = await getSession(sessionId);
    const isFirstMessage = !session || session.messages.length === 0;

    // Store user message
    const userMessageId = `user-${Date.now()}`;
    await addMessage(sessionId, {
      id: userMessageId,
      role: 'user',
      content: message,
    });

    // Create placeholder for assistant message
    const assistantMessageId = `assistant-${Date.now()}`;
    await addMessage(sessionId, {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
    });

    console.log(`[SERVER] Sending prompt to ${state.session.id} with agent: ${agent}`);

    // Generate title async if first message
    if (isFirstMessage) {
      generateTitle(message).then(async (title) => {
        await updateSession(sessionId, { title });
        sendSSE('session_updated', { sessionId, title });
      });
    }

    // Don't await - let it run in background, events will stream
    state.client.session
      .prompt({
        path: { id: state.session.id },
        body: {
          parts: [{ type: 'text', text: message }],
          model: {
            providerID: provider,
            modelID: model,
          },
          agent: agent,
        },
      })
      .then((response: any) => {
        console.log('[PROMPT RESPONSE]:', JSON.stringify(response).substring(0, 500));

        // If events didn't stream it, send the final response
        if (response?.parts) {
          let finalText = '';
          for (const part of response.parts) {
            if (part.type === 'text') {
              finalText += part.text;
              sendSSE('agent_stream', {
                id: part.id || assistantMessageId,
                sessionId,
                text: part.text,
                isFinal: true,
              });
            }
          }

          // Store final assistant message
          updateAssistantMessage(sessionId, assistantMessageId, finalText);
        }
      })
      .catch((err: Error) => {
        console.error('[PROMPT ERROR]', err);
        sendSSE('error', { sessionId, message: err.message });
      });

    return { status: 'processing', sessionId };
  } catch (error) {
    console.error('[CHAT] Error:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};