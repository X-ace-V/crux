// routes/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';

interface ChatBody {
  message: string;
  agent?: string;
  model?: string;
  provider?: string;
}

export const chatRoute = async (req: FastifyRequest<{ Body: ChatBody }>, reply: FastifyReply) => {
  const { message, agent = 'build', model = 'gemini-2.5-flash', provider = 'google' } = req.body;

  if (!state.client || !state.session?.id) {
    return reply.code(400).send({ error: 'Session not initialized' });
  }

  console.log(`[SERVER] Sending prompt to ${state.session.id} with agent: ${agent}`);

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
      // The response contains the full message
      console.log('[PROMPT RESPONSE]:', JSON.stringify(response).substring(0, 500));

      // If events didn't stream it, send the final response
      if (response?.parts) {
        for (const part of response.parts) {
          if (part.type === 'text') {
            sendSSE('agent_stream', {
              id: part.id || 'final',
              text: part.text,
              isFinal: true,
            });
          }
        }
      }
    })
    .catch((err: Error) => console.error('[PROMPT ERROR]', err));

  return { status: 'processing' };
};