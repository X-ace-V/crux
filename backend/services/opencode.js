// services/opencode.js
import { spawn } from 'child_process';
import { createOpencodeClient } from '@opencode-ai/sdk';
import { OPENCODE_CMD, OPENCODE_PORT } from '../config.js';
import { state } from '../state.js';
import { sendSSE } from './sse.js';

// OpenWork config - disable question tool so agent asks in chat
const OPENWORK_CONFIG = {
  permission: {
    question: "deny"
  }
};

export const startOpencodeServer = (cwd) => {
  return new Promise((resolve) => {
    console.log(`[SERVER] Spawning ${OPENCODE_CMD}...`);

    const proc = spawn(OPENCODE_CMD, ['serve', '--port', OPENCODE_PORT.toString()], {
      cwd,
      shell: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(OPENWORK_CONFIG),
      },
    });

    state.serverProcess = proc;

    proc.stdout.on('data', (data) => {
      const msg = data.toString();
      sendSSE('log', { type: 'CLI_OUTPUT', message: msg });
      if (msg.includes('http://')) {
        resolve(`http://127.0.0.1:${OPENCODE_PORT}`);
      }
    });

    proc.stderr.on('data', (data) => {
      console.error(`[CLI ERROR]: ${data}`);
      sendSSE('log', { type: 'CLI_ERROR', message: data.toString() });
    });

    proc.on('close', (code) => {
      console.log(`[CLI] Process exited with code ${code}`);
      sendSSE('system', { message: `CLI exited with code ${code}` });
    });

    // Fallback timeout
    setTimeout(() => resolve(`http://127.0.0.1:${OPENCODE_PORT}`), 3000);
  });
};

export const createClient = (serverUrl) => {
  state.client = createOpencodeClient({ baseUrl: serverUrl });
  return state.client;
};

export const authenticate = async (providerId, apiKey) => {
  await state.client.auth.set({
    path: { id: providerId },
    body: { type: 'api', key: apiKey },
  });
};

export const createSession = async (title = 'OpenWork Session') => {
  const res = await state.client.session.create({
    body: { title },
  });

  state.session = res.data || res;
  if (!state.session.id && state.session.name) {
    state.session.id = state.session.name;
  }

  return state.session;
};

export const killServer = () => {
  if (state.serverProcess) {
    try {
      process.kill(state.serverProcess.pid);
    } catch (e) {
      // Already dead
    }
    state.serverProcess = null;
  }
};