// routes/chat.js
import { state } from '../state.js';

export const chatRoute = async (req, reply) => {
  const { message, model = 'gemini-2.5-flash', provider = 'google' } = req.body;

  if (!state.client || !state.session?.id) {
    return reply.code(400).send({ error: 'Session not initialized' });
  }

  console.log(`[SERVER] Sending prompt to ${state.session.id}`);

  state.client.session
    .prompt({
      path: { id: state.session.id },
      body: {
        parts: [{ type: 'text', text: message }],
        model: {
          providerID: provider,
          modelID: model,
        },
      },
    })
    .catch((err) => console.error('[PROMPT ERROR]', err));

  return { status: 'processing' };
};