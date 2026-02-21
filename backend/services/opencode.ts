// services/opencode.ts
import { spawn } from 'child_process';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { Session } from '@opencode-ai/sdk';
import { OPENCODE_CMD, OPENCODE_PORT } from '../config.js';
import { state, OpencodeClient } from '../state.js';
import { sendSSE } from './sse.js';
import path from 'path';                              
import { fileURLToPath } from 'url';
import { buildMCPConfig } from './mcp.js';
import { buildProviderModelConfig } from '../config/modelConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// OpenCode base config for FULL mode (folder connected)
const buildFullModeConfig = () => ({
  permission: {
    question: 'deny',
    websearch: 'allow',  // Enable built-in Exa websearch
  },
  // Load custom plugin with tools
  plugin: [
    `file://${path.resolve(__dirname, '../custom-plugin/custom-tools.ts')}`,
  ],
  // MCP Servers (loaded dynamically)
  mcp: buildMCPConfig(),
  // Provider model configs (thinkingBudget, etc.) to prevent empty responses
  provider: buildProviderModelConfig(),
});

// OpenCode config for SANDBOX mode (no folder connected)
// Denies all file operation tools at the system level
const buildSandboxModeConfig = () => ({
  permission: {
    question: 'deny',
    websearch: 'allow',  // Web search works in sandbox
    webfetch: 'allow',   // Web fetch works in sandbox
    // Block all file/system operations in sandbox mode
    read: 'deny',
    write: 'deny',
    edit: 'deny',
    bash: 'deny',
    glob: 'deny',
    grep: 'deny',
    list: 'deny',
    patch: 'deny',
    notebook_edit: 'deny',
  },
  // Load custom plugin with tools (web_search, skills still work)
  plugin: [
    `file://${path.resolve(__dirname, '../custom-plugin/custom-tools.ts')}`,
  ],
  // MCP Servers (loaded dynamically)
  mcp: buildMCPConfig(),
  // Provider model configs (thinkingBudget, etc.) to prevent empty responses
  provider: buildProviderModelConfig(),
});

export const startOpencodeServer = (cwd: string, sandboxMode: boolean = false): Promise<string> => {
  return new Promise((resolve, reject) => {
    console.log(`[SERVER] Spawning ${OPENCODE_CMD}... (${sandboxMode ? 'SANDBOX' : 'FULL'} mode)`);

    // Use different config based on mode
    const config = sandboxMode ? buildSandboxModeConfig() : buildFullModeConfig();

    const proc = spawn(OPENCODE_CMD, ['serve', '--port', OPENCODE_PORT.toString()], {
      cwd,
      shell: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        // Browser MCP environment - CDP endpoint for browser automation
        CDP_ENDPOINT: process.env.CDP_ENDPOINT,
      },
    });

    state.serverProcess = proc;
    let resolved = false;

    proc.stdout?.on('data', (data: Buffer) => {
      const msg = data.toString();
      sendSSE('log', { type: 'CLI_OUTPUT', message: msg });
      if (msg.includes('http://') && !resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${OPENCODE_PORT}`);
      }
    });

    proc.stderr?.on('data', (data: Buffer) => {
      console.error(`[CLI ERROR]: ${data}`);
      sendSSE('log', { type: 'CLI_ERROR', message: data.toString() });
    });

    proc.on('close', (code: number | null) => {
      console.log(`[CLI] Process exited with code ${code}`);
      sendSSE('system', { message: `CLI exited with code ${code}` });
      if (!resolved && code !== 0) {
        resolved = true;
        reject(new Error(`OpenCode server exited with code ${code}`));
      }
    });

    // Fallback timeout - only if not resolved yet
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(`http://127.0.0.1:${OPENCODE_PORT}`);
      }
    }, 5000);
  });
};

export const createClient = (serverUrl: string): OpencodeClient => {
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  const username = process.env.OPENCODE_SERVER_USERNAME || 'opencode';
  
  const clientConfig: any = { baseUrl: serverUrl };
  
  // If server password is set, add Basic Auth headers
  if (password) {
    const credentials = Buffer.from(`${username}:${password}`).toString('base64');
    clientConfig.headers = {
      'Authorization': `Basic ${credentials}`
    };
    console.log('[CLIENT] Using Basic Auth for OpenCode server');
  }
  
  state.client = createOpencodeClient(clientConfig);
  return state.client;
};

export const authenticate = async (providerId: string, apiKey: string): Promise<void> => {
  if (!state.client) throw new Error('Client not initialized');
  
  await state.client.auth.set({
    path: { id: providerId },
    body: { type: 'api', key: apiKey },
  });
};

export const createSession = async (title: string = 'OpenWork Session'): Promise<Session> => {
  if (!state.client) throw new Error('Client not initialized');

  const res: any = await state.client.session.create({
    body: { title },
  });

  state.session = res.data || res;
  
  if (!state.session!.id && (state.session as any).name) {
    (state.session as any).id = (state.session as any).name;
  }

  return state.session!;
};

export const killServer = async (): Promise<void> => {
  if (state.serverProcess) {
    const pid = state.serverProcess.pid;
    try {
      if (pid) {
        // On Windows, we need to kill the entire process tree
        // because shell: true spawns cmd.exe which spawns the actual process
        if (process.platform === 'win32') {
          await new Promise<void>((resolve) => {
            const killProc = spawn('taskkill', ['/F', '/T', '/PID', pid.toString()], {
              shell: true,
              stdio: 'ignore',
            });
            killProc.on('close', () => resolve());
            // Timeout in case taskkill hangs
            setTimeout(resolve, 2000);
          });
        } else {
          try {
            process.kill(-pid); // Kill process group on Unix
          } catch {
            process.kill(pid);
          }
        }
      }
    } catch (e) {
      // Already dead
    }
    state.serverProcess = null;
    // Give OS time to release the port
    await new Promise(resolve => setTimeout(resolve, 500));
  }
};

/**
 * Get an existing OpenCode session by ID
 * Returns the session if found, null if not found
 */
export const getSession = async (sessionId: string): Promise<Session | null> => {
  if (!state.client) throw new Error('Client not initialized');

  try {
    const res: any = await state.client.session.get({
      path: { id: sessionId },
    });
    return res.data || res;
  } catch (error: any) {
    // Session not found or other error
    console.log(`[OPENCODE] Session ${sessionId} not found:`, error.message);
    return null;
  }
};