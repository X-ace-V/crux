// channels/channelRouter.ts
// Core orchestrator bridging messaging adapters to the existing chat pipeline.
// Reuses smCreateSession, authenticate, addMessage, client.session.prompt, etc.

import crypto from 'crypto';
import type { SessionState } from '../state.js';
import { globalState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import {
  createSession as smCreateSession,
  getSession as smGetSession,
} from '../services/session/sessionManager.js';
import { startEventListener } from '../listeners/index.js';
import { authenticate } from '../services/session/opencode.js';
import {
  createSession as dbCreateSession,
  addMessage,
} from '../services/storage/database.js';
import { getAllProviderKeys } from '../services/storage/apiKeys.js';
import { getDynamicDefaults } from '../config/modelConfig.js';
import { generateSandboxSystemPrompt } from '../services/session/systemPrompt.js';
import {
  getFinalText,
  getAllParts,
  getPendingMessageIds,
} from '../utils/messageStateHelpers.js';
import { formatAIResponse, splitMessage } from './responseFormatter.js';
import { isCommand, parseCommand, generateHelpText, generateStartText, generateStatusText } from './commandParser.js';
import {
  getDMPolicy,
  getUser,
  createPairingCode,
  bindSession,
  setUserStatus,
} from './pairingStore.js';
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

    if (!combinedText && allParts.length === 0) return;

    // Format for text-only delivery
    const formatted = formatAIResponse(combinedText, allParts);
    const chunks = splitMessage(formatted);

    // Send each chunk
    for (const chunk of chunks) {
      await adapter.sendTextMessage(binding.channelUserId, chunk);
    }

    console.log(`[CHANNEL] Delivered response to ${binding.channelType}:${binding.channelUserId} (${chunks.length} chunks)`);
  } catch (err) {
    console.error(`[CHANNEL] Failed to deliver response to ${binding.channelUserId}:`, err);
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

    case 'mcp': {
      if (cmd.subcommand === 'list') {
        const user = getUser(msg.channelType, msg.channelUserId);
        const sessionState = user?.cruxSessionId
          ? smGetSession(user.cruxSessionId)
          : null;
        if (sessionState?.activeMcpId) {
          await adapter.sendTextMessage(
            msg.channelUserId,
            `Connected MCP: \`${sessionState.activeMcpId}\``,
          );
        } else {
          await adapter.sendTextMessage(msg.channelUserId, 'No MCPs connected to this session.');
        }
      } else {
        await adapter.sendTextMessage(msg.channelUserId, 'Usage: /mcp list');
      }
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

    default:
      await adapter.sendTextMessage(msg.channelUserId, `Unknown command: /${cmd.command}\nType /help for available commands.`);
  }
};

/**
 * Send user message to the AI pipeline.
 * Reuses the same services as chat.ts: smCreateSession, authenticate, addMessage, prompt.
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

    // Ensure provider is authenticated
    const storedKeys = getAllProviderKeys();
    const { provider, model } = getDynamicDefaults(() => storedKeys);

    if (!provider || !model) {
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

    // Fire prompt (response arrives via onSessionIdle)
    sessionState.client.session
      .prompt({
        path: { id: sessionState.opencodeSession.id },
        body: {
          parts: [{ type: 'text', text: msg.text }],
          model: {
            providerID: provider,
            modelID: model,
          },
          agent: 'build',
        },
      })
      .catch((err: Error) => {
        console.error(`[CHANNEL] Prompt error for ${msg.channelUserId}:`, err);
        adapter.sendTextMessage(
          msg.channelUserId,
          `Error: ${err.message}`,
        ).catch(() => {});
      });

    console.log(`[CHANNEL] Prompt sent for ${msg.channelType}:${msg.channelUserId} -> session ${sessionState.sessionId}`);
  } catch (err) {
    console.error(`[CHANNEL] sendToAI error:`, err);
    await adapter.sendTextMessage(
      msg.channelUserId,
      'Something went wrong. Please try again.',
    ).catch(() => {});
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

const cleanupDedup = (): void => {
  const now = Date.now();
  for (const [id, ts] of processedMessages) {
    if (now - ts > DEDUP_TTL) processedMessages.delete(id);
  }
};
