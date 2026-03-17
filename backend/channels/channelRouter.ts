// channels/channelRouter.ts
// Core orchestrator bridging messaging adapters to the existing chat pipeline.
// Reuses smCreateSession, authenticate, addMessage, client.session.prompt, etc.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { SessionState } from '../state.js';
import { globalState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import {
  createSession as smCreateSession,
  getSession as smGetSession,
  stopSession,
  canCreateNewSession,
} from '../services/session/sessionManager.js';
import { startEventListener } from '../listeners/index.js';
import {
  authenticate,
  getSession as getOpencodeSession,
  createSession as createOpencodeSession,
} from '../services/session/opencode.js';
import {
  createSession as dbCreateSession,
  addMessage,
  getAllSessions,
  getSession as dbGetSession,
  updateSession,
} from '../services/storage/database.js';
import { getAllProviderKeys } from '../services/storage/apiKeys.js';
import { getDynamicDefaults } from '../config/modelConfig.js';
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../services/session/systemPrompt.js';
import {
  getFinalText,
  getAllParts,
  getPendingMessageIds,
} from '../utils/messageStateHelpers.js';
import { formatAIResponse, splitMessage } from './responseFormatter.js';
import { isCommand, parseCommand, matchProjectCommand, generateHelpText, generateStartText, generateStatusText } from './commandParser.js';
import {
  getDMPolicy,
  getUser,
  createPairingCode,
  bindSession,
  setUserStatus,
  ensureApprovedUser,
} from './pairingStore.js';
import { getLinkedTelegramUser } from '../services/storage/database.js';
import { getRegisteredProjects } from '../services/skills/projectRegistry.js';
import { getAllMCPList } from '../services/mcp/mcp.js';
import {
  getMCPAuthConfig,
  requiresAuth,
  hasGoogleWorkspaceCredentials,
  getGoogleWorkspaceCredentialPaths,
} from '../services/mcp/mcpAuth.js';
import {
  isConnectorConnected,
  markConnectorConnected,
  getConnectorAuthData,
} from '../services/mcp/connectors.js';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelType,
  ChannelSessionBinding,
} from './types.js';

// ---------------------------------------------------------------------------
// Adapter registry
// ---------------------------------------------------------------------------

const adapters = new Map<ChannelType, ChannelAdapter>();

// Per-user message queue to serialise processing (prevents races)
const userQueues = new Map<string, Promise<void>>();

// Dedup set: rawMessageId -> timestamp (auto-cleaned after 5 min)
const processedMessages = new Map<string, number>();
const DEDUP_TTL = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// Per-session prompt queue: prevents overlapping prompts to the same session.
// The opencode session can only handle one prompt at a time. If a second
// message arrives while the AI is still busy, we buffer it and drain after
// onSessionIdle fires.
// ---------------------------------------------------------------------------

interface QueuedPrompt {
  msg: ChannelMessage;
  adapter: ChannelAdapter;
}

/** Sessions that currently have an in-flight prompt (waiting for onSessionIdle). */
const busySessions = new Set<string>();

/** Buffered messages waiting for the session to become idle. */
const promptBuffer = new Map<string, QueuedPrompt[]>();

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Register a channel adapter and wire its callbacks
 */
export const registerAdapter = (adapter: ChannelAdapter): void => {
  adapters.set(adapter.channelType, adapter);

  adapter.onMessage = (msg: ChannelMessage) => {
    enqueueMessage(msg);
  };

  adapter.onButtonPress = (_userId: string, _buttonId: string) => {
    // Future: handle interactive button presses
  };

  console.log(`[CHANNEL] Registered adapter: ${adapter.channelType}`);
};

/**
 * Get a registered adapter by channel type
 */
export const getAdapter = (channelType: ChannelType): ChannelAdapter | undefined => {
  return adapters.get(channelType);
};

/**
 * Remove a registered adapter (e.g. on disconnect)
 */
export const removeAdapter = (channelType: ChannelType): void => {
  adapters.delete(channelType);
};

/**
 * Called from handleSessionIdle() in sessionHandlers.ts.
 * Checks if the session belongs to a channel user and delivers the response.
 */
export const onSessionIdle = async (sessionState: SessionState): Promise<void> => {
  const sessionId = sessionState.sessionId;
  const binding = globalState.channelSessions.get(sessionId);
  if (!binding) return; // Not a channel session

  const adapter = adapters.get(binding.channelType as ChannelType);
  if (!adapter) return;

  try {
    // Collect final text + parts from all pending messages
    const pendingIds = getPendingMessageIds(sessionState);
    let combinedText = '';
    let allParts: any[] = [];

    for (const msgId of pendingIds) {
      const text = getFinalText(msgId, sessionState);
      const parts = getAllParts(msgId, sessionState);
      if (text) combinedText += (combinedText ? '\n\n' : '') + text;
      allParts = allParts.concat(parts);
    }

    if (!combinedText && allParts.length === 0) {
      // Even if no content, mark session idle so buffered prompts can proceed
      busySessions.delete(sessionId);
      drainPromptBuffer(sessionId);
      return;
    }

    // Format for text-only delivery
    const formatted = formatAIResponse(combinedText, allParts);
    const chunks = splitMessage(formatted);

    // Send each chunk
    for (const chunk of chunks) {
      await adapter.sendTextMessage(binding.channelUserId, chunk);
    }

    // Send created files back via the channel (images/small files)
    await sendCreatedFiles(sessionState, allParts, combinedText, binding, adapter);

    console.log(`[CHANNEL] Delivered response to ${binding.channelType}:${binding.channelUserId} (${chunks.length} chunks)`);
  } catch (err) {
    console.error(`[CHANNEL] Failed to deliver response to ${binding.channelUserId}:`, err);
  } finally {
    // Mark session as no longer busy and drain any buffered messages
    busySessions.delete(sessionId);
    drainPromptBuffer(sessionId);
  }
};

// ---------------------------------------------------------------------------
// Internal pipeline
// ---------------------------------------------------------------------------

/**
 * Enqueue a message for serial processing per user
 */
const enqueueMessage = (msg: ChannelMessage): void => {
  const queueKey = `${msg.channelType}:${msg.channelUserId}`;
  const prev = userQueues.get(queueKey) ?? Promise.resolve();
  const next = prev.then(() => handleIncomingMessage(msg)).catch((err) => {
    console.error(`[CHANNEL] Error processing message from ${queueKey}:`, err);
  });
  userQueues.set(queueKey, next);
};

/**
 * Main incoming message handler
 */
const handleIncomingMessage = async (msg: ChannelMessage): Promise<void> => {
  // Dedup
  if (processedMessages.has(msg.rawMessageId)) return;
  processedMessages.set(msg.rawMessageId, Date.now());
  cleanupDedup();

  const adapter = adapters.get(msg.channelType);
  if (!adapter) return;

  // Check DM policy
  const policy = getDMPolicy();
  if (policy === 'disabled') {
    await adapter.sendTextMessage(
      msg.channelUserId,
      'Messaging is currently disabled. Please use the web interface.',
    );
    return;
  }

  // Telegram auth gate: only linked users can proceed, skip pairing flow entirely
  if (msg.channelType === 'telegram') {
    const linked = await getLinkedTelegramUser(msg.channelUserId);
    if (!linked) {
      console.log(`[CHANNEL] Telegram user ${msg.channelUserId} not linked — dropping message`);
      return;
    }
    ensureApprovedUser('telegram', msg.channelUserId, msg.displayName, linked.userId);
    await routeApprovedMessage(msg, adapter);
    return;
  }

  // Look up existing user
  const user = getUser(msg.channelType, msg.channelUserId);

  if (policy === 'open') {
    // Open mode: auto-approve everyone
    if (!user || user.status !== 'approved') {
      createPairingCode(msg.channelType, msg.channelUserId, msg.displayName);
      setUserStatus(msg.channelType, msg.channelUserId, 'approved');
    }
    await routeApprovedMessage(msg, adapter);
    return;
  }

  if (!user || user.status === 'pending') {
    // New or pending user — start pairing flow
    await handlePairingFlow(msg, adapter);
    return;
  }

  if (user.status === 'blocked') {
    // Silently ignore blocked users
    return;
  }

  // Approved user
  await routeApprovedMessage(msg, adapter);
};

/**
 * Handle the pairing flow for new/pending users
 */
const handlePairingFlow = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const code = createPairingCode(msg.channelType, msg.channelUserId, msg.displayName);

  // Send pairing code to user
  await adapter.sendTextMessage(
    msg.channelUserId,
    [
      `Welcome to *Crux AI*!`,
      '',
      `Your pairing code is: *${code}*`,
      '',
      'Share this code with the admin to get approved.',
      'The code expires in 10 minutes.',
    ].join('\n'),
  );

  // Notify web UI
  sendSSE('channel_pairing_request', {
    channelType: msg.channelType,
    channelUserId: msg.channelUserId,
    displayName: msg.displayName,
    code,
  });

  console.log(`[CHANNEL] Pairing code ${code} generated for ${msg.channelType}:${msg.channelUserId}`);
};

/**
 * Route a message from an approved user
 */
const routeApprovedMessage = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  if (msg.isCommand || isCommand(msg.text)) {
    const cmd = parseCommand(msg.text);
    await executeCommand(cmd, msg, adapter);
  } else {
    await sendToAI(msg, adapter);
  }
};

/**
 * Execute a slash command
 */
const executeCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  switch (cmd.command) {
    case 'start':
      await adapter.sendTextMessage(msg.channelUserId, generateStartText());
      break;

    case 'help':
      await adapter.sendTextMessage(msg.channelUserId, generateHelpText());
      break;

    case 'status': {
      const user = getUser(msg.channelType, msg.channelUserId);
      const sessionState = user?.cruxSessionId
        ? smGetSession(user.cruxSessionId)
        : null;
      await adapter.sendTextMessage(
        msg.channelUserId,
        generateStatusText(
          user?.status === 'approved',
          user?.cruxSessionId || null,
          sessionState?.currentModel || '',
          sessionState?.currentProvider || '',
        ),
      );
      break;
    }

    case 'projects': {
      await handleProjectsCommand(msg, adapter);
      break;
    }

    case 'sessions': {
      await handleSessionsCommand(msg, adapter);
      break;
    }

    case 'continue': {
      await handleContinueCommand(cmd, msg, adapter);
      break;
    }

    case 'exit': {
      await handleExitCommand(msg, adapter);
      break;
    }

    case 'mcp': {
      await handleMcpCommand(cmd, msg, adapter);
      break;
    }

    case 'model': {
      const user = getUser(msg.channelType, msg.channelUserId);
      const sessionState = user?.cruxSessionId
        ? smGetSession(user.cruxSessionId)
        : null;
      if (sessionState?.currentModel) {
        await adapter.sendTextMessage(
          msg.channelUserId,
          `Current model: *${sessionState.currentProvider}/${sessionState.currentModel}*`,
        );
      } else {
        await adapter.sendTextMessage(msg.channelUserId, 'No model configured yet.');
      }
      break;
    }

    case 'session': {
      if (cmd.subcommand === 'new') {
        // Clear the existing session binding so a new one is created on next message
        const user = getUser(msg.channelType, msg.channelUserId);
        if (user?.cruxSessionId) {
          globalState.channelSessions.delete(user.cruxSessionId);
          bindSession(msg.channelType, msg.channelUserId, '');
        }
        await adapter.sendTextMessage(msg.channelUserId, 'New session will start with your next message.');
      } else {
        const user = getUser(msg.channelType, msg.channelUserId);
        await adapter.sendTextMessage(
          msg.channelUserId,
          user?.cruxSessionId
            ? `Session ID: \`${user.cruxSessionId.substring(0, 8)}...\``
            : 'No active session. Send a message to start one.',
        );
      }
      break;
    }

    default: {
      // Check for dynamic project-name command (e.g. /my-app)
      const project = matchProjectCommand(cmd.command);
      if (project) {
        await handleDynamicProjectCommand(project, msg, adapter);
      } else {
        await adapter.sendTextMessage(msg.channelUserId, `Unknown command: /${cmd.command}\nType /help for available commands.`);
      }
    }
  }
};

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------

/**
 * /projects — List registered project folders
 */
const handleProjectsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const projects = getRegisteredProjects();

  if (projects.length === 0) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      'No projects registered. Connect a folder from the web UI first.',
    );
    return;
  }

  const lines = ['*Registered Projects*', ''];
  projects.forEach((p, i) => {
    lines.push(`${i + 1}. ${p.name}`);
    lines.push(`   📁 ${p.path}`);
  });
  lines.push('', 'Use /<folder-name> to open a project session.');

  await adapter.sendTextMessage(msg.channelUserId, lines.join('\n'));
};

/**
 * /<folder-name> — Dynamic project command: create a folder-based session
 */
const handleDynamicProjectCommand = async (
  project: { name: string; path: string },
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  try {
    // Exit current session if any
    await exitCurrentSession(msg.channelType, msg.channelUserId);

    if (!canCreateNewSession()) {
      await adapter.sendTextMessage(
        msg.channelUserId,
        'Maximum concurrent sessions reached. Use /exit first.',
      );
      return;
    }

    const sessionId = `channel-${crypto.randomUUID()}`;

    const chUser = getUser(msg.channelType, msg.channelUserId);
    const cruxUserId = chUser?.cruxUserId || '';
    const cruxUsername = chUser?.cruxUserId || 'channel-user';
    const sessionState = await smCreateSession({
      sessionId,
      userId: cruxUserId,
      username: cruxUsername,
      folderPath: project.path,
      sandboxMode: false,
    });

    // Create DB session
    await dbCreateSession(sessionId, 'opencode', project.path);

    // Inject system prompt
    const storedKeys = getAllProviderKeys();
    const { provider, model } = getDynamicDefaults(() => storedKeys);

    if (sessionState.client && sessionState.opencodeSession && provider && model) {
      sessionState.currentProvider = provider;
      sessionState.currentModel = model;
      const sysPrompt = generateSystemPrompt(project.path, model, provider);
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: sysPrompt }] },
      });
    }

    // Start event listener
    startEventListener(sessionState);

    // Bind session to channel user
    bindSession(msg.channelType, msg.channelUserId, sessionId);
    const binding: ChannelSessionBinding = {
      channelType: msg.channelType,
      channelUserId: msg.channelUserId,
      adapterKey: msg.channelType,
    };
    globalState.channelSessions.set(sessionId, binding);

    // Store opencode IDs
    if (sessionState.opencodeSession) {
      await updateSession(sessionId, {
        opencodeSessionId: sessionState.opencodeSession.id,
        opencodeProjectId: (sessionState.opencodeSession as any).projectID || null,
      });
    }

    await adapter.sendTextMessage(
      msg.channelUserId,
      `Connected to *${project.name}*\n📁 ${project.path}`,
    );

    console.log(`[CHANNEL] Project session created: ${sessionId} -> ${project.path}`);
  } catch (err) {
    console.error(`[CHANNEL] Failed to create project session for ${project.name}:`, err);
    await adapter.sendTextMessage(
      msg.channelUserId,
      `Failed to connect to project "${project.name}". Please try again.`,
    );
  }
};

/**
 * /sessions — List 10 most recent sessions
 */
const handleSessionsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  try {
    const sessions = await getAllSessions();

    if (sessions.length === 0) {
      await adapter.sendTextMessage(msg.channelUserId, 'No sessions found.');
      return;
    }

    // Sort by updatedAt desc, take top 10
    const sorted = sessions
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 10);

    const lines = ['*Recent Sessions (top 10)*', ''];
    sorted.forEach((s, i) => {
      const title = s.title || 'Untitled';
      const date = new Date(s.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const mode = s.mode === 'sandbox' ? 'sandbox' : 'opencode';
      lines.push(`${i + 1}. ${title} (${mode}) - ${date}`);
    });
    lines.push('', 'Use /continue <title> to resume a session.');

    await adapter.sendTextMessage(msg.channelUserId, lines.join('\n'));
  } catch (err) {
    console.error(`[CHANNEL] Failed to list sessions:`, err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to retrieve sessions.');
  }
};

/**
 * /continue <title> — Resume a session by fuzzy title match
 */
const handleContinueCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  // Combine subcommand + args as the search term
  const searchTerm = [cmd.subcommand, cmd.args].filter(Boolean).join(' ').trim();

  if (!searchTerm) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      'Usage: /continue <session title>\nExample: /continue fix login bug',
    );
    return;
  }

  try {
    const sessions = await getAllSessions();
    const match = sessions.find((s) =>
      s.title?.toLowerCase().includes(searchTerm.toLowerCase()),
    );

    if (!match) {
      await adapter.sendTextMessage(
        msg.channelUserId,
        `No session matching "${searchTerm}". Try /sessions to see available sessions.`,
      );
      return;
    }

    // Exit current session if any
    await exitCurrentSession(msg.channelType, msg.channelUserId);

    if (!canCreateNewSession()) {
      await adapter.sendTextMessage(
        msg.channelUserId,
        'Maximum concurrent sessions reached. Use /exit first.',
      );
      return;
    }

    const sessionId = match.id;
    const isSandbox = !match.folderPath;

    const storedKeys = getAllProviderKeys();
    const { provider, model } = getDynamicDefaults(() => storedKeys);

    if (!provider || !model) {
      await adapter.sendTextMessage(
        msg.channelUserId,
        'No AI provider configured. Please set up an API key in the web interface.',
      );
      return;
    }

    // Create session state via session manager
    const chUser = getUser(msg.channelType, msg.channelUserId);
    const sessionState = await smCreateSession({
      sessionId,
      userId: chUser?.cruxUserId || '',
      username: chUser?.cruxUserId || 'channel-user',
      folderPath: isSandbox ? null : match.folderPath,
      sandboxMode: isSandbox,
      sandboxPath: isSandbox ? (match.sandboxPath ?? undefined) : undefined,
      provider,
      model,
    });

    // Try to resume existing opencode session if stored
    const storedOpencodeSessionId = match.opencodeSessionId;
    let opencodeSessionId: string;
    let opencodeProjectId: string | null = match.opencodeProjectId;

    if (storedOpencodeSessionId && sessionState.client) {
      const existingSession = await getOpencodeSession(sessionState, storedOpencodeSessionId);
      if (existingSession) {
        opencodeSessionId = existingSession.id;
        opencodeProjectId = (existingSession as any).projectID || opencodeProjectId;
        sessionState.opencodeSession = existingSession;
      } else {
        // Session not found — create fresh
        const newSession = await createOpencodeSession(sessionState);
        opencodeSessionId = newSession.id;
        opencodeProjectId = (newSession as any).projectID || null;
        await injectSystemPrompt(sessionState, opencodeSessionId, isSandbox, match.folderPath, model, provider);
        await updateSession(sessionId, { opencodeSessionId, opencodeProjectId });
      }
    } else if (sessionState.client) {
      const newSession = await createOpencodeSession(sessionState);
      opencodeSessionId = newSession.id;
      opencodeProjectId = (newSession as any).projectID || null;
      await injectSystemPrompt(sessionState, opencodeSessionId, isSandbox, match.folderPath, model, provider);
      await updateSession(sessionId, { opencodeSessionId, opencodeProjectId });
    }

    // Start event listener
    startEventListener(sessionState);

    // Bind session
    bindSession(msg.channelType, msg.channelUserId, sessionId);
    const binding: ChannelSessionBinding = {
      channelType: msg.channelType,
      channelUserId: msg.channelUserId,
      adapterKey: msg.channelType,
    };
    globalState.channelSessions.set(sessionId, binding);

    await adapter.sendTextMessage(
      msg.channelUserId,
      `Resumed: *${match.title || 'Untitled'}*`,
    );

    console.log(`[CHANNEL] Resumed session ${sessionId} for ${msg.channelUserId}`);
  } catch (err) {
    console.error(`[CHANNEL] Failed to resume session:`, err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to resume session. Please try again.');
  }
};

/**
 * /exit — Exit current session
 */
const handleExitCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const user = getUser(msg.channelType, msg.channelUserId);

  if (!user?.cruxSessionId) {
    await adapter.sendTextMessage(msg.channelUserId, 'No active session.');
    return;
  }

  try {
    await exitCurrentSession(msg.channelType, msg.channelUserId);
    await adapter.sendTextMessage(
      msg.channelUserId,
      'Session ended. Send any message to start a new one.',
    );
  } catch (err) {
    console.error(`[CHANNEL] Failed to exit session:`, err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to exit session.');
  }
};

/**
 * /mcp — Enhanced MCP command (list all or connect specific)
 *
 * Supports fuzzy name matching: "/mcp google workspace" → resolves to MCP ID "gmail".
 * Replicates the connect route's MCP registration logic (client.mcp.add + client.mcp.connect).
 */
const handleMcpCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  // Resolve crux userId for connector queries
  const channelUser = getUser(msg.channelType, msg.channelUserId);
  const mcpUserId = channelUser?.cruxUserId || undefined;

  if (cmd.subcommand === 'list' || !cmd.subcommand) {
    // List all available MCPs
    const mcps = await getAllMCPList(mcpUserId);

    if (mcps.length === 0) {
      await adapter.sendTextMessage(msg.channelUserId, 'No MCPs available.');
      return;
    }

    const lines = ['*Available MCPs*', ''];
    mcps.forEach((m) => {
      const status = m.connected ? '🟢' : '⚪';
      const auth = m.requiresAuth ? '🔐' : '';
      lines.push(`${status} *${m.id}* — ${m.name} ${auth}`);
    });
    lines.push('', 'Use /mcp <id> to connect (e.g. /mcp gmail).');

    await adapter.sendTextMessage(msg.channelUserId, lines.join('\n'));
    return;
  }

  // Combine subcommand + args to handle multi-word names like "google workspace"
  const rawInput = [cmd.subcommand, cmd.args].filter(Boolean).join(' ').trim();

  const user = getUser(msg.channelType, msg.channelUserId);
  const sessionState = user?.cruxSessionId
    ? smGetSession(user.cruxSessionId)
    : null;

  // Resolve the MCP ID from user input (fuzzy match by ID or name)
  const mcpId = await resolveMCPId(rawInput, sessionState?.userId || undefined);

  if (!sessionState || !sessionState.client) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      'No active session. Send a message first to start one, then try /mcp again.',
    );
    return;
  }

  if (!mcpId) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      `MCP "${rawInput}" not found. Try /mcp list to see available MCPs.`,
    );
    return;
  }

  const authConfig = getMCPAuthConfig(mcpId);
  if (!authConfig) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      `MCP "${mcpId}" not found. Try /mcp list.`,
    );
    return;
  }

  try {
    const client = sessionState.client;
    const channelUserId = sessionState.userId || '';
    const alreadyConnected = await isConnectorConnected(channelUserId, mcpId);

    // Check credentials for OAuth MCPs
    if (authConfig.type === 'local' && authConfig.authType === 'custom_oauth') {
      if (!await hasGoogleWorkspaceCredentials(channelUserId)) {
        await adapter.sendTextMessage(
          msg.channelUserId,
          `*${authConfig.name}* requires OAuth setup first.\nPlease connect it from the web UI to complete the Google sign-in, then try /mcp ${mcpId} again.`,
        );
        return;
      }
    }

    if (authConfig.authType === 'api_key') {
      const authData = await getConnectorAuthData(channelUserId, mcpId);
      if (!authData?.credentials?.apiKey) {
        await adapter.sendTextMessage(
          msg.channelUserId,
          `*${authConfig.name}* requires an API key.\nPlease configure it from the web UI first.`,
        );
        return;
      }
    }

    // Disconnect previous active MCP if different
    if (sessionState.activeMcpId && sessionState.activeMcpId !== mcpId) {
      try {
        await client.mcp.disconnect({ path: { name: sessionState.activeMcpId } });
        console.log(`[CHANNEL] Disconnected previous MCP: ${sessionState.activeMcpId}`);
      } catch {
        // Ignore — may not have been connected
      }
      sessionState.activeMcpId = null;
    }

    // Run opencode_oauth auth if needed (remote MCPs)
    if (requiresAuth(mcpId) && !alreadyConnected && authConfig.type !== 'local') {
      try {
        await client.mcp.auth.authenticate({ path: { name: mcpId } });
        console.log(`[CHANNEL] MCP auth completed for ${mcpId}`);
      } catch (authErr: any) {
        console.error(`[CHANNEL] MCP auth error for ${mcpId}:`, authErr?.message);
      }
    }

    // Register MCP with the opencode session if not already connected
    if (!alreadyConnected) {
      await registerMCPWithSession(client, mcpId, authConfig, channelUserId);
    }

    // Connect
    console.log(`[CHANNEL] Connecting MCP ${mcpId}...`);
    await client.mcp.connect({ path: { name: mcpId } });

    sessionState.activeMcpId = mcpId;
    await markConnectorConnected(channelUserId, mcpId);

    await adapter.sendTextMessage(
      msg.channelUserId,
      `Connected MCP: *${authConfig.name}*`,
    );
    console.log(`[CHANNEL] MCP connected: ${mcpId} for session ${sessionState.sessionId}`);
  } catch (err: any) {
    console.error(`[CHANNEL] Failed to connect MCP ${mcpId}:`, err?.message || err);
    await adapter.sendTextMessage(
      msg.channelUserId,
      `Failed to connect "${authConfig.name}". Try /mcp list.`,
    );
  }
};

/**
 * Resolve a user-typed MCP name to its actual MCP ID.
 * Supports: exact ID match, exact name match (case-insensitive),
 * and partial name match (e.g. "google" → "gmail").
 */
const resolveMCPId = async (input: string, userId?: string): Promise<string | null> => {
  const lower = input.toLowerCase();
  const mcps = await getAllMCPList(userId);

  // 1. Exact ID match
  const byId = mcps.find((m) => m.id.toLowerCase() === lower);
  if (byId) return byId.id;

  // 2. Exact name match (case-insensitive)
  const byName = mcps.find((m) => m.name.toLowerCase() === lower);
  if (byName) return byName.id;

  // 3. Partial name match (input is substring of name)
  const byPartial = mcps.find((m) => m.name.toLowerCase().includes(lower));
  if (byPartial) return byPartial.id;

  // 4. Partial ID match
  const byPartialId = mcps.find((m) => m.id.toLowerCase().includes(lower));
  if (byPartialId) return byPartialId.id;

  return null;
};

/**
 * Register an MCP with the opencode session (client.mcp.add).
 * Replicates the logic from connectMCPRoute for MCPs that need
 * special config (credentials, env vars, headers).
 */
const registerMCPWithSession = async (
  client: any,
  mcpId: string,
  authConfig: ReturnType<typeof getMCPAuthConfig>,
  userId?: string,
): Promise<void> => {
  try {
    if (mcpId === 'gmail' && userId) {
      const paths = await getGoogleWorkspaceCredentialPaths(userId);
      await client.mcp.add({
        body: {
          name: 'gmail',
          config: {
            type: 'local',
            command: ['npx', 'tsx', path.resolve(__dirname, '..', 'google-workspace', 'index.ts')],
            enabled: false,
            environment: {
              GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
              GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
            },
          },
        },
      });
      console.log(`[CHANNEL] Registered Gmail MCP with credential paths`);
    } else if (mcpId === 'stitch' && userId) {
      const authData = await getConnectorAuthData(userId, 'stitch');
      const stitchApiKey = authData?.credentials?.apiKey as string | undefined;
      if (stitchApiKey) {
        await client.mcp.add({
          body: {
            name: 'stitch',
            config: {
              type: 'remote',
              url: 'https://stitch.googleapis.com/mcp',
              enabled: false,
              headers: { 'X-Goog-Api-Key': stitchApiKey },
              oauth: false,
            },
          },
        });
        console.log(`[CHANNEL] Registered Stitch MCP with API key`);
      }
    } else if (mcpId === 'framer' && userId) {
      const authData = await getConnectorAuthData(userId, 'framer');
      const framerUrl = authData?.credentials?.mcpUrl as string | undefined;
      if (framerUrl) {
        await client.mcp.add({
          body: {
            name: 'framer',
            config: {
              type: 'remote',
              url: framerUrl,
              enabled: false,
              oauth: false,
            },
          },
        });
        console.log(`[CHANNEL] Registered Framer MCP with URL`);
      }
    }
    // Other MCPs (context7, excalidraw, etc.) use config from buildMCPConfig
    // and don't need special registration
  } catch (err) {
    // May already be registered — log and continue
    console.warn(`[CHANNEL] MCP registration for ${mcpId} (may already exist):`, err);
  }
};

// ---------------------------------------------------------------------------
// AI message pipeline
// ---------------------------------------------------------------------------

/**
 * Send user message to the AI pipeline.
 * If the session already has an in-flight prompt, the message is buffered
 * and will be sent automatically once the current prompt completes (via onSessionIdle).
 */
const sendToAI = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  try {
    // Show typing indicator
    await adapter.sendTypingIndicator(msg.channelUserId).catch(() => {});

    // Resolve or create session
    const sessionState = await resolveSession(msg);
    if (!sessionState || !sessionState.client || !sessionState.opencodeSession?.id) {
      await adapter.sendTextMessage(
        msg.channelUserId,
        'Failed to initialize AI session. Please try again.',
      );
      return;
    }

    const sessionId = sessionState.sessionId;

    // If session is busy with a previous prompt, buffer this message
    if (busySessions.has(sessionId)) {
      const buf = promptBuffer.get(sessionId) ?? [];
      buf.push({ msg, adapter });
      promptBuffer.set(sessionId, buf);
      console.log(`[CHANNEL] Session ${sessionId} busy — buffered message (${buf.length} in queue)`);
      return;
    }

    // Mark session as busy before firing prompt
    busySessions.add(sessionId);

    await firePrompt(sessionState, msg, adapter);
  } catch (err) {
    console.error(`[CHANNEL] sendToAI error:`, err);
    await adapter.sendTextMessage(
      msg.channelUserId,
      'Something went wrong. Please try again.',
    ).catch(() => {});
  }
};

/**
 * Actually fire a prompt to the opencode session. Called by sendToAI (first message)
 * and by drainPromptBuffer (subsequent buffered messages).
 */
const firePrompt = async (
  sessionState: SessionState,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  // Ensure provider is authenticated
  const storedKeys = getAllProviderKeys();
  const { provider, model } = getDynamicDefaults(() => storedKeys);

  if (!provider || !model) {
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(
      msg.channelUserId,
      'No AI provider configured. Please set up an API key in the web interface.',
    );
    return;
  }

  // Authenticate provider on session
  const providerKey = storedKeys.find((k) => k.id === provider);
  if (providerKey) {
    await authenticate(sessionState, provider, providerKey.apiKey).catch((err) => {
      console.error(`[CHANNEL] Auth failed for ${provider}:`, err);
    });
  }

  // Update session model/provider
  sessionState.currentProvider = provider;
  sessionState.currentModel = model;

  // Create DB records
  const userMessageId = `user-${Date.now()}`;
  await addMessage(sessionState.sessionId, {
    id: userMessageId,
    role: 'user',
    content: msg.text,
  });

  const assistantMessageId = `assistant-${Date.now()}`;
  await addMessage(sessionState.sessionId, {
    id: assistantMessageId,
    role: 'assistant',
    finalText: '',
    parts: [],
  });

  // Build prompt parts
  const promptParts: any[] = [];

  // Handle file attachments
  if (msg.fileAttachment) {
    const { buffer, mimetype, filename } = msg.fileAttachment;
    const sessionPath = sessionState.sandboxPath || sessionState.folderPath;

    if (sessionPath) {
      // Write file to session directory
      const fileDest = path.join(sessionPath, filename);
      fs.writeFileSync(fileDest, buffer);
      console.log(`[CHANNEL] Saved attachment to ${fileDest}`);
    }

    if (mimetype.startsWith('image/')) {
      // Send image as base64 data URL for vision
      const base64 = buffer.toString('base64');
      promptParts.push({
        type: 'file',
        url: `data:${mimetype};base64,${base64}`,
        mime: mimetype,
      });
      if (msg.text) {
        promptParts.push({ type: 'text', text: msg.text });
      } else {
        promptParts.push({ type: 'text', text: `I've sent an image (${filename}). Please analyze it.` });
      }
    } else {
      // Non-image file: mention the file in context
      const textContent = `I've uploaded a file: ${filename} (${mimetype})`;
      if (sessionPath) {
        promptParts.push({ type: 'text', text: `${textContent}\nFile saved at: ${path.join(sessionPath, filename)}${msg.text ? '\n\n' + msg.text : ''}` });
      } else {
        promptParts.push({ type: 'text', text: `${textContent}${msg.text ? '\n\n' + msg.text : ''}` });
      }
    }
  } else {
    promptParts.push({ type: 'text', text: msg.text });
  }

  // Fire prompt (response arrives via onSessionIdle)
  sessionState.client!.session
    .prompt({
      path: { id: sessionState.opencodeSession!.id },
      body: {
        parts: promptParts,
        model: {
          providerID: provider,
          modelID: model,
        },
        agent: 'build',
      },
    })
    .catch((err: Error) => {
      console.error(`[CHANNEL] Prompt error for ${msg.channelUserId}:`, err);
      // On error, release busy lock so buffered messages can proceed
      busySessions.delete(sessionState.sessionId);
      drainPromptBuffer(sessionState.sessionId);
      adapter.sendTextMessage(
        msg.channelUserId,
        `Error: ${err.message}`,
      ).catch(() => {});
    });

  console.log(`[CHANNEL] Prompt sent for ${msg.channelType}:${msg.channelUserId} -> session ${sessionState.sessionId}`);
};

/**
 * Drain the prompt buffer for a session: send the next buffered message.
 * Called from onSessionIdle after the AI response is delivered.
 */
const drainPromptBuffer = (sessionId: string): void => {
  const buf = promptBuffer.get(sessionId);
  if (!buf || buf.length === 0) {
    promptBuffer.delete(sessionId);
    return;
  }

  // Take the next message
  const next = buf.shift()!;
  if (buf.length === 0) promptBuffer.delete(sessionId);

  console.log(`[CHANNEL] Draining prompt buffer for ${sessionId} (${buf.length} remaining)`);

  // Mark busy again and fire
  busySessions.add(sessionId);

  // Resolve the session (it should still be alive)
  const user = getUser(next.msg.channelType, next.msg.channelUserId);
  const sessionState = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;

  if (sessionState?.client && sessionState.opencodeSession?.id) {
    next.adapter.sendTypingIndicator(next.msg.channelUserId).catch(() => {});
    firePrompt(sessionState, next.msg, next.adapter).catch((err) => {
      console.error(`[CHANNEL] Drain firePrompt error:`, err);
      busySessions.delete(sessionId);
      drainPromptBuffer(sessionId);
    });
  } else {
    // Session died — discard buffer
    console.warn(`[CHANNEL] Session ${sessionId} no longer alive, discarding ${buf.length + 1} buffered messages`);
    busySessions.delete(sessionId);
    promptBuffer.delete(sessionId);
  }
};

/**
 * Resolve an existing session or create a new one for the channel user.
 */
const resolveSession = async (msg: ChannelMessage): Promise<SessionState | null> => {
  const user = getUser(msg.channelType, msg.channelUserId);

  // Check for existing live session
  if (user?.cruxSessionId) {
    const existing = smGetSession(user.cruxSessionId);
    if (existing?.client && existing.opencodeSession?.id) {
      return existing;
    }
    // Session died — clear binding and create new
    globalState.channelSessions.delete(user.cruxSessionId);
  }

  // Create new session
  const sessionId = `channel-${crypto.randomUUID()}`;

  try {
    const sessionState = await smCreateSession({
      sessionId,
      userId: user?.cruxUserId || '',
      username: user?.cruxUserId || 'channel-user',
      sandboxMode: true,
    });

    console.log(`[CHANNEL] Created session ${sessionId} for ${msg.channelType}:${msg.channelUserId}`);

    // Inject system prompt
    const storedKeys = getAllProviderKeys();
    const { provider, model } = getDynamicDefaults(() => storedKeys);

    if (sessionState.client && sessionState.opencodeSession && provider && model) {
      sessionState.currentProvider = provider;
      sessionState.currentModel = model;
      const sysPrompt = generateSandboxSystemPrompt(model, provider);
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: sysPrompt }] },
      });
    }

    // Start event listener
    startEventListener(sessionState);

    // Create DB session
    await dbCreateSession(sessionId, 'sandbox', null, sessionState.sandboxPath);

    // Bind session to channel user
    bindSession(msg.channelType, msg.channelUserId, sessionId);

    const binding: ChannelSessionBinding = {
      channelType: msg.channelType,
      channelUserId: msg.channelUserId,
      adapterKey: msg.channelType,
    };
    globalState.channelSessions.set(sessionId, binding);

    return sessionState;
  } catch (err) {
    console.error(`[CHANNEL] Failed to create session for ${msg.channelUserId}:`, err);
    return null;
  }
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Exit (stop) the current channel session for a user, cleaning up all bindings.
 */
const exitCurrentSession = async (
  channelType: ChannelType,
  channelUserId: string,
): Promise<void> => {
  const user = getUser(channelType, channelUserId);
  if (!user?.cruxSessionId) return;

  const sessionId = user.cruxSessionId;

  // Clean up prompt queue state
  busySessions.delete(sessionId);
  promptBuffer.delete(sessionId);

  try {
    await stopSession(sessionId);
  } catch (err) {
    console.error(`[CHANNEL] Error stopping session ${sessionId}:`, err);
  }

  globalState.channelSessions.delete(sessionId);
  bindSession(channelType, channelUserId, '');
};

/**
 * Inject system prompt into an opencode session.
 */
const injectSystemPrompt = async (
  sessionState: SessionState,
  opencodeSessionId: string,
  isSandbox: boolean,
  folderPath: string | null,
  model: string,
  provider: string,
): Promise<void> => {
  if (!sessionState.client) return;

  const systemPrompt = isSandbox
    ? generateSandboxSystemPrompt(model, provider)
    : generateSystemPrompt(folderPath!, model, provider);

  await sessionState.client.session.prompt({
    path: { id: opencodeSessionId },
    body: {
      noReply: true,
      parts: [{ type: 'text', text: systemPrompt }],
    },
  });
};

/**
 * After a response, detect files to send back via the channel.
 *
 * Detection sources (in order):
 * 1. file_diff parts with operation 'created' (file write tools)
 * 2. File paths from any tool inputs (read, write, bash commands)
 * 3. Absolute file paths mentioned in the AI's text response
 * 4. Fallback: scan session directory for recently-created sendable files
 *
 * The fallback (4) is critical for sandbox sessions where the AI creates
 * files via bash/write but the text doesn't mention the full path.
 */
const sendCreatedFiles = async (
  sessionState: SessionState,
  allParts: any[],
  combinedText: string,
  binding: ChannelSessionBinding,
  adapter: ChannelAdapter,
): Promise<void> => {
  const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
  const SENDABLE_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg',
    '.pdf', '.txt', '.csv', '.json', '.xml',
    '.js', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.md',
    '.zip', '.tar', '.gz', '.tgz',
    '.doc', '.docx', '.xls', '.xlsx', '.pptx',
  ]);

  const basePath = sessionState.sandboxPath || sessionState.folderPath;
  const sentFiles = new Set<string>(); // Dedup by absolute path

  /**
   * Try to send a single file. Returns true if sent.
   */
  const trySendFile = async (filePath: string): Promise<boolean> => {
    try {
      const absPath = path.isAbsolute(filePath)
        ? filePath
        : basePath ? path.join(basePath, filePath) : null;

      if (!absPath) return false;
      if (sentFiles.has(absPath)) return false; // Already sent
      if (!fs.existsSync(absPath)) return false;

      const stats = fs.statSync(absPath);
      if (!stats.isFile()) return false;
      if (stats.size > MAX_FILE_SIZE || stats.size === 0) return false;

      const ext = path.extname(absPath).toLowerCase();
      if (!SENDABLE_EXTENSIONS.has(ext)) return false;

      const buffer = fs.readFileSync(absPath);
      const filename = path.basename(absPath);
      const mimetype = extToMime(ext);

      await adapter.sendFile(binding.channelUserId, buffer, mimetype, filename, filename);
      sentFiles.add(absPath);
      console.log(`[CHANNEL] Sent file: ${filename} (${stats.size} bytes)`);
      return true;
    } catch (err) {
      console.error(`[CHANNEL] Failed to send file ${filePath}:`, err);
      return false;
    }
  };

  // 1. file_diff parts with operation 'created'
  const createdDiffs = allParts.filter(
    (p: any) => p.type === 'file_diff' && p.operation === 'created' && p.path,
  );
  for (const diff of createdDiffs) {
    await trySendFile(diff.path);
  }

  // 2. Extract file paths from ALL tool inputs (read, write, bash, etc.)
  //    This catches cases like the AI doing `read` on a .xlsx file in the sandbox
  const toolParts = allParts.filter((p: any) => p.type === 'tool');
  for (const tool of toolParts) {
    // Check tool input for file paths
    const input = tool.input || {};
    const filePath = input.file_path || input.path || input.filePath || '';
    if (filePath) await trySendFile(filePath);

    // For bash tools, extract paths from the command string
    if (tool.tool === 'bash' && input.command) {
      extractAndSendPaths(input.command, trySendFile);
    }
  }

  // 3. Extract absolute file paths from the AI's text response
  if (combinedText) {
    await extractAndSendPaths(combinedText, trySendFile);
  }

  // 4. Fallback: If nothing was sent yet, scan the session directory for
  //    recently-created files that match sendable extensions.
  //    This covers the common case where the AI creates a file in the sandbox
  //    but the text just says "look in your workspace" without a full path.
  if (sentFiles.size === 0 && basePath) {
    try {
      // Look for filenames mentioned in the AI text (e.g. "Monthly_Expense_Tracker.xlsx")
      const filenameRegex = /[\w./-]+\.([a-zA-Z0-9]{2,5})\b/g;
      const mentionedFilenames = new Set<string>();
      let fnMatch: RegExpExecArray | null;
      const searchText = combinedText + ' ' + allParts
        .filter((p: any) => p.type === 'tool')
        .map((p: any) => {
          const fp = p.input?.file_path || p.input?.path || p.input?.filePath || '';
          const cmd = p.input?.command || '';
          return `${fp} ${cmd}`;
        })
        .join(' ');

      while ((fnMatch = filenameRegex.exec(searchText)) !== null) {
        const fname = path.basename(fnMatch[0]);
        const ext = path.extname(fname).toLowerCase();
        if (SENDABLE_EXTENSIONS.has(ext)) {
          mentionedFilenames.add(fname);
        }
      }

      // Try to send each mentioned filename from the session directory
      for (const fname of mentionedFilenames) {
        const fullPath = path.join(basePath, fname);
        await trySendFile(fullPath);
      }
    } catch (err) {
      // Non-critical — ignore scan errors
      console.error(`[CHANNEL] Fallback file scan error:`, err);
    }
  }
};

/**
 * Extract absolute file paths from a string and try to send each one.
 * Handles paths with spaces (backtick-quoted or otherwise).
 */
const extractAndSendPaths = async (
  text: string,
  trySendFile: (p: string) => Promise<boolean>,
): Promise<void> => {
  // Match backtick-quoted paths (handles spaces): `/Users/foo/Application Support/file.xlsx`
  const backtickPathRegex = /`(\/(?:Users|home|tmp|var|opt|Library)[^`]+\.[a-zA-Z0-9]+)`/g;
  let match: RegExpExecArray | null;
  while ((match = backtickPathRegex.exec(text)) !== null) {
    await trySendFile(match[1]);
  }

  // Match simple paths without spaces
  const simplePathRegex = /(\/(?:Users|home|tmp|var|opt|Library)\/[^\s,`'"*?<>|]+\.[a-zA-Z0-9]+)/g;
  while ((match = simplePathRegex.exec(text)) !== null) {
    await trySendFile(match[1]);
  }
};

/**
 * Map file extension to MIME type
 */
const extToMime = (ext: string): string => {
  const map: Record<string, string> = {
    // Images
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    // Documents
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    // Archives
    '.zip': 'application/zip',
    '.tar': 'application/x-tar',
    '.gz': 'application/gzip',
    '.tgz': 'application/gzip',
    // Text / Code
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.xml': 'application/xml',
    '.js': 'text/javascript',
    '.ts': 'text/typescript',
    '.tsx': 'text/typescript',
    '.jsx': 'text/javascript',
    '.py': 'text/x-python',
    '.html': 'text/html',
    '.css': 'text/css',
    '.md': 'text/markdown',
  };
  return map[ext] || 'application/octet-stream';
};

const cleanupDedup = (): void => {
  const now = Date.now();
  for (const [id, ts] of processedMessages) {
    if (now - ts > DEDUP_TTL) processedMessages.delete(id);
  }
};
