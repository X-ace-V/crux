import Fastify from 'fastify';
import cors from '@fastify/cors';
import { createOpencodeClient } from '@opencode-ai/sdk';
import { spawn, exec } from 'child_process';
import os from 'os';

const state = {
  client: null,
  session: null,
  sseResponse: null,
  serverProcess: null,
};

const fastify = Fastify({ logger: true });
await fastify.register(cors, { origin: '*' });

// --- Helper: Send SSE ---
const sendSSE = (type, data) => {
  if (state.sseResponse) {
    state.sseResponse.write(`event: ${type}\n`);
    state.sseResponse.write(`data: ${JSON.stringify(data)}\n\n`);
  }
};

// --- Helper: Open Folder Dialog ---
const openFolderDialog = () => {
  return new Promise((resolve) => {
    const platform = os.platform();
    let cmd = '';
    
    if (platform === 'win32') {
       cmd = `powershell -Command "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq 'OK') { Write-Host $d.SelectedPath }"`;
    } else {
       cmd = `echo "${process.cwd()}"`; 
    }

    exec(cmd, (error, stdout, stderr) => {
      if (error) {
        console.error("Dialog Error:", stderr);
        resolve(null); 
      } else {
        resolve(stdout.trim());
      }
    });
  });
};

// --- Helper: Start CLI Server ---
const startOpencodeServer = (cwd) => {
  return new Promise((resolve) => {
    const command = os.platform() === 'win32' ? 'opencode.cmd' : 'opencode';
    const port = 3999;
    
    console.log(`[SERVER] Spawning ${command}...`);

    const proc = spawn(command, ['serve', '--port', port.toString()], {
      cwd: cwd,
      shell: true,
      stdio: 'pipe' 
    });

    state.serverProcess = proc;

    proc.stdout.on('data', (data) => {
      const msg = data.toString();
      sendSSE('log', { type: 'CLI_OUTPUT', message: msg });
      if (msg.includes('http://')) resolve(`http://127.0.0.1:${port}`);
    });

    proc.stderr.on('data', (data) => {
      console.error(`[CLI ERROR]: ${data}`);
      sendSSE('log', { type: 'CLI_ERROR', message: data.toString() });
    });

    setTimeout(() => resolve(`http://127.0.0.1:${port}`), 3000); 
  });
};

// --- API: Browse ---
fastify.get('/api/browse', async (req, reply) => {
  const path = await openFolderDialog();
  if (!path) return reply.code(400).send({ error: "No folder selected" });
  return { path };
});

// --- API: SSE ---
fastify.get('/api/events', (req, reply) => {
  const { raw } = reply;
  raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });
  state.sseResponse = raw;
  sendSSE('system', { message: 'Backend Connected' });
});

// --- API: Init ---
fastify.post('/api/init', async (req, reply) => {
  const { folderPath, apiKey } = req.body;

  try {
    if (state.serverProcess) try { process.kill(state.serverProcess.pid) } catch(e) {}

    const serverUrl = await startOpencodeServer(folderPath);
    console.log(`[SERVER] CLI running at ${serverUrl}`);

    state.client = createOpencodeClient({ baseUrl: serverUrl });

    await state.client.auth.set({
      path: { id: "google" },
      body: { type: "api", key: apiKey }
    });

    const sessionRes = await state.client.session.create({
      body: { title: "MVP Session" }
    });

    state.session = sessionRes.data || sessionRes;
    if (!state.session.id && state.session.name) state.session.id = state.session.name;
    
    console.log(`[SERVER] Session ID: ${state.session.id}`);

    startSDKListener();

    return { success: true, sessionId: state.session.id };
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: error.message });
  }
});

// --- API: Chat ---
fastify.post('/api/chat', async (req, reply) => {
  const { message } = req.body;
  
  if (!state.client || !state.session || !state.session.id) {
    return reply.code(400).send({ error: "Session invalid." });
  }

  console.log(`[SERVER] Sending prompt to ${state.session.id}`);

  state.client.session.prompt({
    path: { id: state.session.id },
    body: { 
        parts: [{ type: "text", text: message }],
        model: { 
          providerID: "google", 
          modelID: "gemini-2.5-flash" 
        } 
    }
  }).catch(err => console.error("[PROMPT ERROR]", err));

  return { status: "processing" };
});

// --- SDK Event Listener (FIXED - correct nesting) ---
async function startSDKListener() {
  try {
    const events = await state.client.event.subscribe();
    console.log("[LISTENER] Subscribed.");

    for await (const event of events.stream) {
      const { type, properties } = event;
      
      switch (type) {
        // --- Message Part Updated (streaming text, tools, reasoning) ---
        case 'message.part.updated': {
          // Data is in properties.part, not properties directly
          const part = properties.part;
          if (!part) break;

          // Handle text parts (the actual response)
          if (part.type === 'text' && part.text) {
            console.log(`[TEXT]: ${part.text}`);
            sendSSE('agent_stream', { 
              id: part.id,
              messageId: part.messageID,
              text: part.text,
              delta: properties.delta // incremental text if available
            });
          }
          // Handle reasoning/thinking
          else if (part.type === 'reasoning' && part.text) {
            console.log(`[REASONING]: ${part.text.substring(0, 50)}...`);
            sendSSE('agent_reasoning', {
              id: part.id,
              messageId: part.messageID,
              text: part.text,
              delta: properties.delta
            });
          }
          // Handle tool calls
          else if (part.type === 'tool') {
            console.log(`[TOOL]: ${part.tool} - ${part.state?.status}`);
            sendSSE('agent_tool', {
              id: part.id,
              messageId: part.messageID,
              tool: part.tool,
              callId: part.callID,
              status: part.state?.status,
              input: part.state?.input,
              output: part.state?.output,
              title: part.state?.title
            });
          }
          // Handle step markers
          else if (part.type === 'step-start') {
            sendSSE('step_start', { id: part.id, messageId: part.messageID });
          }
          else if (part.type === 'step-finish') {
            sendSSE('step_finish', { 
              id: part.id, 
              messageId: part.messageID,
              reason: part.reason,
              cost: part.cost,
              tokens: part.tokens
            });
          }
          break;
        }

        // --- Message Updated (message metadata) ---
        case 'message.updated': {
          // Data is in properties.info, not properties directly
          const info = properties.info;
          if (!info) break;

          // Only forward assistant messages with completion info
          if (info.role === 'assistant' && info.time?.completed) {
            console.log(`[MESSAGE COMPLETE]: ${info.id}`);
            sendSSE('message_complete', {
              id: info.id,
              sessionId: info.sessionID,
              role: info.role,
              cost: info.cost,
              tokens: info.tokens,
              finish: info.finish
            });
          }
          break;
        }

        // --- Session Events ---
        case 'session.status': {
          const status = properties.status || properties;
          console.log(`[SESSION STATUS]: ${status}`);
          sendSSE('session_status', { status });
          break;
        }

        case 'session.idle': {
          console.log(`[SESSION IDLE]`);
          sendSSE('session_idle', { idle: true });
          break;
        }

        case 'session.diff': {
          sendSSE('file_change', {
            path: properties.path,
            diff: properties.diff
          });
          break;
        }

        case 'server.connected': {
          sendSSE('system', { message: 'OpenCode server connected' });
          break;
        }

        case 'server.heartbeat': {
          // Ignore heartbeats
          break;
        }

        default: {
          // Log unknown events for debugging
          if (!type.startsWith('session.')) {
            console.log(`[UNHANDLED]: ${type}`);
          }
        }
      }
    }
  } catch (err) {
    console.error("[LISTENER CRASH]", err);
    sendSSE('error', { message: err.message });
  }
}

try { await fastify.listen({ port: 3000 }); } 
catch (err) { fastify.log.error(err); process.exit(1); }