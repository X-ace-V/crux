// channels/commandHandlers.ts
// All slash command execution and button press routing

import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import type { SessionState } from '../state.js';
import { globalState } from '../state.js';
import {
  createSession as smCreateSession,
  getSession as smGetSession,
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
  getAllSessions,
  updateSession,
  initDatabase,
} from '../services/storage/database.js';
import { getAllProviderKeys } from '../services/storage/apiKeys.js';
import { getDynamicDefaults, getDefaultModelForProvider, PROVIDER_MODEL_MAP } from '../config/modelConfig.js';
import { generateSystemPrompt } from '../services/session/systemPrompt.js';
import { parseCommand, matchProjectCommand, generateStartText, generateStatusText } from './commandParser.js';
import { getUser, bindSession } from './pairingStore.js';
import { getRegisteredProjects } from '../services/skills/projectRegistry.js';
import { getAllMCPList } from '../services/mcp/mcp.js';
import {
  getMCPAuthConfig,
  hasGoogleWorkspaceCredentials,
  getGoogleWorkspaceCredentialPaths,
} from '../services/mcp/mcpAuth.js';
import {
  isConnectorConnected,
  markConnectorConnected,
  getConnectorAuthData,
} from '../services/mcp/connectors.js';
import { exitCurrentSession, injectSystemPrompt, resolveSlug } from './sessionHelpers.js';
import { clearSessionBuffer } from './channelRouter.js';
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelSessionBinding,
  MenuItem,
} from './types.js';
import { createLogger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const log = createLogger('CHANNEL');

// ---------------------------------------------------------------------------
// Command dispatcher
// ---------------------------------------------------------------------------

export const executeCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  switch (cmd.command) {
    case 'start':
      await adapter.sendTextMessage(msg.channelUserId, generateStartText());
      break;

    case 'help': {
      const helpItems: MenuItem[] = [
        { id: 'cmd:projects', title: 'Projects', description: 'List project folders' },
        { id: 'cmd:sessions', title: 'Sessions', description: 'Recent sessions' },
        { id: 'cmd:provider', title: 'Provider', description: 'Switch AI provider' },
        { id: 'cmd:model', title: 'Model', description: 'Switch AI model' },
        { id: 'cmd:current', title: 'Current', description: 'Current provider & model' },
        { id: 'cmd:mcp list', title: 'MCP', description: 'Connect an MCP' },
        { id: 'cmd:status', title: 'Status', description: 'Session info' },
        { id: 'cmd:cancel', title: 'Cancel', description: 'Cancel queued messages' },
        { id: 'cmd:session new', title: 'New Session', description: 'Start new session' },
        { id: 'cmd:exit', title: 'Exit', description: 'Exit current session' },
      ];
      await adapter.sendMenu(msg.channelUserId, 'Crux AI — Commands', 'Tap a command or type it directly.', 'Commands', helpItems);
      break;
    }

    case 'status': {
      const user = await getUser(msg.channelType, msg.channelUserId);
      const sessionState = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;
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

    case 'projects':
      await handleProjectsCommand(msg, adapter);
      break;

    case 'sessions':
      await handleSessionsCommand(msg, adapter);
      break;

    case 'continue':
      await handleContinueCommand(cmd, msg, adapter);
      break;

    case 'exit':
      await handleExitCommand(msg, adapter);
      break;

    case 'cancel': {
      const user = await getUser(msg.channelType, msg.channelUserId);
      if (user?.cruxSessionId) {
        const cleared = clearSessionBuffer(user.cruxSessionId);
        await adapter.sendTextMessage(msg.channelUserId, cleared > 0 ? `Cancelled ${cleared} queued message(s).` : 'No queued messages to cancel.');
      } else {
        await adapter.sendTextMessage(msg.channelUserId, 'No active session.');
      }
      break;
    }

    case 'mcp':
      await handleMcpCommand(cmd, msg, adapter);
      break;

    case 'current': {
      const user = await getUser(msg.channelType, msg.channelUserId);
      const ss = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;
      if (ss?.currentProvider && ss?.currentModel) {
        await adapter.sendTextMessage(msg.channelUserId, `*Provider:* ${ss.currentProvider}\n*Model:* ${ss.currentModel}`);
      } else {
        await adapter.sendTextMessage(msg.channelUserId, 'No provider/model active yet. Send a message to start a session.');
      }
      break;
    }

    case 'provider':
      await handleProviderCommand(cmd, msg, adapter);
      break;

    case 'model':
      await handleModelCommand(cmd, msg, adapter);
      break;

    case 'session': {
      if (cmd.subcommand === 'new') {
        const user = await getUser(msg.channelType, msg.channelUserId);
        if (user?.cruxSessionId) {
          globalState.channelSessions.delete(user.cruxSessionId);
          await bindSession(msg.channelType, msg.channelUserId, '');
        }
        await adapter.sendTextMessage(msg.channelUserId, 'New session will start with your next message.');
      } else {
        const user = await getUser(msg.channelType, msg.channelUserId);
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
// Button press handler
// ---------------------------------------------------------------------------

export const handleButtonPress = async (
  adapter: ChannelAdapter,
  userId: string,
  buttonId: string,
): Promise<void> => {
  const [action, value] = buttonId.split(':', 2);
  if (!action || !value) return;

  const channelType = adapter.channelType;
  const user = await getUser(channelType, userId);
  const sessionState = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;

  // Ensure DB is initialized for any button action that may need it
  const slug = await resolveSlug(user?.cruxUserId ?? null);
  if (slug) await initDatabase(slug);

  if (action === 'provider') {
    const resolvedUsername = sessionState?.username || slug;
    if (!resolvedUsername) return;
    const storedKeys = getAllProviderKeys(resolvedUsername);
    const fakeMsg: ChannelMessage = {
      channelType, channelUserId: userId, displayName: '', text: '',
      isCommand: false, rawMessageId: '', timestamp: Date.now(),
    };
    await switchProvider(value, fakeMsg, adapter, sessionState, storedKeys);
  } else if (action === 'model') {
    const fakeMsg: ChannelMessage = {
      channelType, channelUserId: userId, displayName: '', text: '',
      isCommand: false, rawMessageId: '', timestamp: Date.now(),
    };
    await switchModel(value, fakeMsg, adapter, sessionState);
  } else if (action === 'cmd') {
    const fakeMsg: ChannelMessage = {
      channelType, channelUserId: userId, displayName: '', text: `/${value}`,
      isCommand: true, rawMessageId: `btn-${Date.now()}`, timestamp: Date.now(),
    };
    const parsed = parseCommand(fakeMsg.text);
    await executeCommand(parsed, fakeMsg, adapter);
  }
};

// ---------------------------------------------------------------------------
// Provider / Model commands
// ---------------------------------------------------------------------------

const handleProviderCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const user = await getUser(msg.channelType, msg.channelUserId);
  const sessionState = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;
  const resolvedUsername = sessionState?.username;
  if (!resolvedUsername) {
    await adapter.sendTextMessage(msg.channelUserId, 'Please link your account first from the Crux web interface.');
    return;
  }
  const storedKeys = getAllProviderKeys(resolvedUsername);
  const configuredProviders = storedKeys.map(k => k.id);

  if (configuredProviders.length === 0) {
    await adapter.sendTextMessage(msg.channelUserId, 'No AI providers configured. Please set up API keys in the web interface.');
    return;
  }

  if (cmd.subcommand) {
    const match = configuredProviders.find(p => p.toLowerCase() === cmd.subcommand.toLowerCase())
      || configuredProviders.find(p => p.toLowerCase().includes(cmd.subcommand.toLowerCase()));

    if (!match) {
      await adapter.sendTextMessage(msg.channelUserId, `Unknown provider: "${cmd.subcommand}"\nConfigured: ${configuredProviders.join(', ')}`);
      return;
    }

    await switchProvider(match, msg, adapter, sessionState, storedKeys);
    return;
  }

  const current = sessionState?.currentProvider || 'none';
  const items = configuredProviders.map(p => ({
    id: `provider:${p}`,
    title: p === current ? `${p} (current)` : p,
  }));

  await adapter.sendMenu(msg.channelUserId, 'Switch Provider', `Current: *${current}*`, 'Select', items);
};

const handleModelCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const user = await getUser(msg.channelType, msg.channelUserId);
  const sessionState = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;
  const currentProvider = sessionState?.currentProvider;
  const currentModel = sessionState?.currentModel;

  if (!currentProvider) {
    await adapter.sendTextMessage(msg.channelUserId, 'No provider active. Use /provider to set one first.');
    return;
  }

  const models = PROVIDER_MODEL_MAP[currentProvider] || [];

  if (cmd.subcommand) {
    const match = models.find(m => m.toLowerCase() === cmd.subcommand.toLowerCase())
      || models.find(m => m.toLowerCase().includes(cmd.subcommand.toLowerCase()));

    if (!match) {
      await adapter.sendTextMessage(msg.channelUserId, `Unknown model: "${cmd.subcommand}"\nAvailable for ${currentProvider}: ${models.join(', ')}`);
      return;
    }

    await switchModel(match, msg, adapter, sessionState);
    return;
  }

  if (models.length === 0) {
    await adapter.sendTextMessage(msg.channelUserId, `No models configured for ${currentProvider}.`);
    return;
  }

  const items = models.map(m => ({
    id: `model:${m}`,
    title: m === currentModel ? `${m} (current)` : m,
  }));

  await adapter.sendMenu(msg.channelUserId, 'Switch Model', `Provider: *${currentProvider}*\nCurrent: *${currentModel || 'default'}*`, 'Select', items);
};

const switchProvider = async (
  providerId: string,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  sessionState: SessionState | null | undefined,
  storedKeys: { id: string; apiKey: string }[],
): Promise<void> => {
  const defaultModel = getDefaultModelForProvider(providerId);
  if (!defaultModel) {
    await adapter.sendTextMessage(msg.channelUserId, `No models available for ${providerId}.`);
    return;
  }

  if (sessionState) {
    const key = storedKeys.find(k => k.id === providerId);
    if (key) {
      await authenticate(sessionState, providerId, key.apiKey).catch(err => {
        log.error(`Auth failed switching to ${providerId}:`, err);
      });
    }
    sessionState.currentProvider = providerId;
    sessionState.currentModel = defaultModel;
  }

  await adapter.sendTextMessage(msg.channelUserId, `Switched to *${providerId}* / *${defaultModel}*`);
};

const switchModel = async (
  modelId: string,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  sessionState: SessionState | null | undefined,
): Promise<void> => {
  if (sessionState) {
    sessionState.currentModel = modelId;
  }

  await adapter.sendTextMessage(msg.channelUserId, `Switched to model: *${modelId}*`);
};

// ---------------------------------------------------------------------------
// Project commands
// ---------------------------------------------------------------------------

const handleProjectsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const projects = getRegisteredProjects();

  if (projects.length === 0) {
    await adapter.sendTextMessage(msg.channelUserId, 'No projects registered. Connect a folder from the web UI first.');
    return;
  }

  const lines = ['*Registered Projects*', ''];
  projects.forEach((p, i) => {
    lines.push(`${i + 1}. ${p.name}`);
    lines.push(`   \u{1F4C1} ${path.basename(p.path)}`);
  });
  lines.push('', 'Use /<folder-name> to open a project session.');

  await adapter.sendTextMessage(msg.channelUserId, lines.join('\n'));
};

const handleDynamicProjectCommand = async (
  project: { name: string; path: string },
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  try {
    await exitCurrentSession(msg.channelType, msg.channelUserId);

    if (!canCreateNewSession()) {
      await adapter.sendTextMessage(msg.channelUserId, 'Maximum concurrent sessions reached. Use /exit first.');
      return;
    }

    const sessionId = `channel-${crypto.randomUUID()}`;

    const chUser = await getUser(msg.channelType, msg.channelUserId);
    const cruxUserId = chUser?.cruxUserId || '';
    const userSlug = await resolveSlug(chUser?.cruxUserId ?? null);
    const cruxUsername = userSlug;
    if (!cruxUsername) {
      await adapter.sendTextMessage(msg.channelUserId, 'Please link your account first from the Crux web interface.');
      return;
    }

    // Bind early so messages arriving during setup queue instead of creating duplicate sessions
    await bindSession(msg.channelType, msg.channelUserId, sessionId);

    const sessionState = await smCreateSession({
      sessionId,
      userId: cruxUserId,
      username: cruxUsername,
      folderPath: project.path,
      sandboxMode: false,
    });

    await initDatabase(cruxUsername);
    await dbCreateSession(sessionId, 'opencode', project.path, null, cruxUsername);

    const storedKeys = getAllProviderKeys(cruxUsername);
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

    startEventListener(sessionState);

    const binding: ChannelSessionBinding = {
      channelType: msg.channelType,
      channelUserId: msg.channelUserId,
      adapterKey: msg.channelType,
    };
    globalState.channelSessions.set(sessionId, binding);

    if (sessionState.opencodeSession) {
      await updateSession(sessionId, {
        opencodeSessionId: sessionState.opencodeSession.id,
        opencodeProjectId: (sessionState.opencodeSession as any).projectID || null,
      });
    }

    await adapter.sendTextMessage(msg.channelUserId, `Connected to *${project.name}*\n\u{1F4C1} ${path.basename(project.path)}`);
    log.info(`Project session created: ${sessionId} -> ${project.path}`);
  } catch (err) {
    log.error(`Failed to create project session for ${project.name}:`, err);
    await adapter.sendTextMessage(msg.channelUserId, `Failed to connect to project "${project.name}". Please try again.`);
  }
};

// ---------------------------------------------------------------------------
// Session commands
// ---------------------------------------------------------------------------

const handleSessionsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  try {
    // Ensure DB is initialized before querying sessions
    const chUser = await getUser(msg.channelType, msg.channelUserId);
    const slug = await resolveSlug(chUser?.cruxUserId ?? null);
    if (!slug) {
      await adapter.sendTextMessage(msg.channelUserId, 'Please link your account first from the Crux web interface.');
      return;
    }
    await initDatabase(slug);

    const sessions = await getAllSessions();

    if (sessions.length === 0) {
      await adapter.sendTextMessage(msg.channelUserId, 'No sessions found.');
      return;
    }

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
    log.error('Failed to list sessions:', err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to retrieve sessions.');
  }
};

const handleContinueCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const searchTerm = [cmd.subcommand, cmd.args].filter(Boolean).join(' ').trim();

  if (!searchTerm) {
    await adapter.sendTextMessage(msg.channelUserId, 'Usage: /continue <session title>\nExample: /continue fix login bug');
    return;
  }

  try {
    // Ensure DB is initialized before querying sessions
    const continueChUser = await getUser(msg.channelType, msg.channelUserId);
    const continueSlug = await resolveSlug(continueChUser?.cruxUserId ?? null);
    if (!continueSlug) {
      await adapter.sendTextMessage(msg.channelUserId, 'Please link your account first from the Crux web interface.');
      return;
    }
    await initDatabase(continueSlug);

    const sessions = await getAllSessions();
    const match = sessions.find((s) => s.title?.toLowerCase().includes(searchTerm.toLowerCase()));

    if (!match) {
      await adapter.sendTextMessage(msg.channelUserId, `No session matching "${searchTerm}". Try /sessions to see available sessions.`);
      return;
    }

    await exitCurrentSession(msg.channelType, msg.channelUserId);

    if (!canCreateNewSession()) {
      await adapter.sendTextMessage(msg.channelUserId, 'Maximum concurrent sessions reached. Use /exit first.');
      return;
    }

    const sessionId = match.id;
    const isSandbox = !match.folderPath;

    const continueUser = await getUser(msg.channelType, msg.channelUserId);
    const continueSlugForKeys = await resolveSlug(continueUser?.cruxUserId ?? null);
    if (!continueSlugForKeys) {
      await adapter.sendTextMessage(msg.channelUserId, 'Please link your account first from the Crux web interface.');
      return;
    }
    // Bind early so messages arriving during setup queue instead of creating duplicate sessions
    await bindSession(msg.channelType, msg.channelUserId, sessionId);

    await initDatabase(continueSlugForKeys);
    const storedKeys = getAllProviderKeys(continueSlugForKeys);
    const { provider, model } = getDynamicDefaults(() => storedKeys);

    if (!provider || !model) {
      await adapter.sendTextMessage(msg.channelUserId, 'No AI provider configured. Please set up an API key in the web interface.');
      return;
    }

    const sessionState = await smCreateSession({
      sessionId,
      userId: continueUser?.cruxUserId || '',
      username: continueSlugForKeys,
      folderPath: isSandbox ? null : match.folderPath,
      sandboxMode: isSandbox,
      sandboxPath: isSandbox ? (match.sandboxPath ?? undefined) : undefined,
      provider,
      model,
    });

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

    startEventListener(sessionState);

    const binding: ChannelSessionBinding = {
      channelType: msg.channelType,
      channelUserId: msg.channelUserId,
      adapterKey: msg.channelType,
    };
    globalState.channelSessions.set(sessionId, binding);

    await adapter.sendTextMessage(msg.channelUserId, `Resumed: *${match.title || 'Untitled'}*`);
    log.info(`Resumed session ${sessionId} for ${msg.channelUserId}`);
  } catch (err) {
    log.error('Failed to resume session:', err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to resume session. Please try again.');
  }
};

const handleExitCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const user = await getUser(msg.channelType, msg.channelUserId);

  if (!user?.cruxSessionId) {
    await adapter.sendTextMessage(msg.channelUserId, 'No active session.');
    return;
  }

  try {
    await exitCurrentSession(msg.channelType, msg.channelUserId);
    await adapter.sendTextMessage(msg.channelUserId, 'Session ended. Send any message to start a new one.');
  } catch (err) {
    log.error('Failed to exit session:', err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to exit session.');
  }
};

// ---------------------------------------------------------------------------
// MCP command
// ---------------------------------------------------------------------------

const handleMcpCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const channelUser = await getUser(msg.channelType, msg.channelUserId);
  const mcpUserId = channelUser?.cruxUserId || undefined;

  if (cmd.subcommand === 'list' || !cmd.subcommand) {
    const mcps = await getAllMCPList(mcpUserId);

    if (mcps.length === 0) {
      await adapter.sendTextMessage(msg.channelUserId, 'No MCPs available.');
      return;
    }

    const lines = ['*Available MCPs*', ''];
    mcps.forEach((m) => {
      const status = m.connected ? '\u{1F7E2}' : '\u26AA';
      const auth = m.authType && m.authType !== 'none' ? '\u{1F510}' : '';
      lines.push(`${status} *${m.id}* \u2014 ${m.name} ${auth}`);
    });
    lines.push('', 'Use /mcp <id> to connect (e.g. /mcp gmail).');

    await adapter.sendTextMessage(msg.channelUserId, lines.join('\n'));
    return;
  }

  const rawInput = [cmd.subcommand, cmd.args].filter(Boolean).join(' ').trim();

  const user = await getUser(msg.channelType, msg.channelUserId);
  const sessionState = user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null;

  const mcpId = await resolveMCPId(rawInput, sessionState?.userId || undefined);

  if (!sessionState || !sessionState.client) {
    await adapter.sendTextMessage(msg.channelUserId, 'No active session. Send a message first to start one, then try /mcp again.');
    return;
  }

  if (!mcpId) {
    await adapter.sendTextMessage(msg.channelUserId, `MCP "${rawInput}" not found. Try /mcp list to see available MCPs.`);
    return;
  }

  const authConfig = getMCPAuthConfig(mcpId);
  if (!authConfig) {
    await adapter.sendTextMessage(msg.channelUserId, `MCP "${mcpId}" not found. Try /mcp list.`);
    return;
  }

  try {
    const client = sessionState.client;
    const channelUserId = sessionState.userId || '';
    const alreadyConnected = await isConnectorConnected(channelUserId, mcpId);

    if (authConfig.type === 'local' && authConfig.authType === 'custom_oauth') {
      if (!await hasGoogleWorkspaceCredentials(channelUserId)) {
        await adapter.sendTextMessage(msg.channelUserId, `*${authConfig.name}* requires OAuth setup first.\nPlease connect it from the web UI, then try /mcp ${mcpId} again.`);
        return;
      }
    }

    if (authConfig.authType === 'api_key') {
      const authData = await getConnectorAuthData(channelUserId, mcpId);
      if (!authData?.credentials?.apiKey) {
        await adapter.sendTextMessage(msg.channelUserId, `*${authConfig.name}* requires an API key.\nPlease configure it from the web UI first.`);
        return;
      }
    }

    if (sessionState.activeMcpId && sessionState.activeMcpId !== mcpId) {
      try {
        await client.mcp.disconnect({ path: { name: sessionState.activeMcpId } });
      } catch { /* ignore */ }
      sessionState.activeMcpId = null;
    }

    if (!alreadyConnected) {
      await registerMCPWithSession(client, mcpId, authConfig, channelUserId);
    }

    await client.mcp.connect({ path: { name: mcpId } });

    sessionState.activeMcpId = mcpId;
    await markConnectorConnected(channelUserId, mcpId);

    await adapter.sendTextMessage(msg.channelUserId, `Connected MCP: *${authConfig.name}*`);
    log.info(`MCP connected: ${mcpId} for session ${sessionState.sessionId}`);
  } catch (err: any) {
    log.error(`Failed to connect MCP ${mcpId}:`, err?.message || err);
    await adapter.sendTextMessage(msg.channelUserId, `Failed to connect "${authConfig.name}". Try /mcp list.`);
  }
};

const resolveMCPId = async (input: string, userId?: string): Promise<string | null> => {
  const lower = input.toLowerCase();
  const mcps = await getAllMCPList(userId);

  const byId = mcps.find((m) => m.id.toLowerCase() === lower);
  if (byId) return byId.id;

  const byName = mcps.find((m) => m.name.toLowerCase() === lower);
  if (byName) return byName.id;

  const byPartial = mcps.find((m) => m.name.toLowerCase().includes(lower));
  if (byPartial) return byPartial.id;

  const byPartialId = mcps.find((m) => m.id.toLowerCase().includes(lower));
  if (byPartialId) return byPartialId.id;

  return null;
};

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
            enabled: true,
            environment: {
              GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
              GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
            },
          },
        },
      });
    } else if (mcpId === 'stitch' && userId) {
      const authData = await getConnectorAuthData(userId, 'stitch');
      const stitchApiKey = authData?.credentials?.apiKey as string | undefined;
      if (stitchApiKey) {
        await client.mcp.add({
          body: { name: 'stitch', config: { type: 'remote', url: 'https://stitch.googleapis.com/mcp', enabled: true, headers: { 'X-Goog-Api-Key': stitchApiKey }, oauth: false } },
        });
      }
    } else if (mcpId === 'framer' && userId) {
      const authData = await getConnectorAuthData(userId, 'framer');
      const framerUrl = authData?.credentials?.mcpUrl as string | undefined;
      if (framerUrl) {
        await client.mcp.add({
          body: { name: 'framer', config: { type: 'remote', url: framerUrl, enabled: true, oauth: false } },
        });
      }
    } else if (authConfig) {
      const isLocal = authConfig.type === 'local';
      const enableConfig: any = {
        enabled: true,
        ...(isLocal
          ? { type: 'local', command: authConfig.command, timeout: 300000 }
          : { type: 'remote', url: authConfig.url }),
      };
      if (authConfig.authType !== 'opencode_oauth') {
        enableConfig.oauth = false;
      }
      if (authConfig.authType === 'custom_oauth' && !isLocal && userId) {
        enableConfig.oauth = false;
        const authData = await getConnectorAuthData(userId, mcpId);
        const accessToken = authData?.credentials?.accessToken as string | undefined;
        if (accessToken) {
          enableConfig.headers = { Authorization: `Bearer ${accessToken}` };
        }
      }
      await client.mcp.add({ body: { name: mcpId, config: enableConfig } });
      log.debug(`Registered ${mcpId} MCP (generic)`);
    }
  } catch (err) {
    log.warn(`MCP registration for ${mcpId} (may already exist):`, err);
  }
};
