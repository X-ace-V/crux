// routes/init.js
import { state } from '../state.js';
import {
  startOpencodeServer,
  createClient,
  authenticate,
  createSession,
  killServer,
} from '../services/opencode.js';
import { startEventListener } from '../listeners/index.js';

export const initRoute = async (req, reply) => {
  const { folderPath, apiKey, provider = 'google' } = req.body;

  try {
    // Kill existing server if running
    killServer();

    // Start CLI server
    const serverUrl = await startOpencodeServer(folderPath);
    console.log(`[SERVER] CLI running at ${serverUrl}`);

    // Create client and authenticate
    createClient(serverUrl);
    await authenticate(provider, apiKey);

    // Create session
    const session = await createSession();
    console.log(`[SERVER] Session ID: ${session.id}`);

    // Start listening to events
    startEventListener();

    return { success: true, sessionId: session.id };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: error.message });
  }
};