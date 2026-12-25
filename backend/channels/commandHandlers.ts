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
} from '../services/storage/database.js';
import { getAllProviderKeys } from '../services/storage/apiKeys.js';
import { getDynamicDefaults, PROVIDER_MODEL_MAP, isChatProvider, NO_CHAT_PROVIDER_HELP } from '../config/modelConfig.js';
import { getOpencodeFreeModels } from '../routes/models.js';
import { generateSystemPrompt } from '../services/session/systemPrompt.js';
import { parseCommand, matchProjectCommand, matchProjectByName, unescapeCommandName, generateStartText, generateStatusText } from './commandParser.js';
import { getUser, bindSession } from './pairingStore.js';
import { getRegisteredProjects } from '../services/skills/projectRegistry.js';
import { getAllMCPList } from '../services/mcp/mcp.js';
import {
  getMCPAuthConfig,
  hasGoogleWorkspaceCredentials,
  getGoogleWorkspaceCredentialPaths,
} from '../services/mcp/mcpAuth.js';
import { applyMcpSchemaProxy } from '../services/mcp/mcpSchemaProxy.js';
import {
  markConnectorConnected,
  getConnectorAuthData,
} from '../services/mcp/connectors.js';
import { exitCurrentSession, injectSystemPrompt, resolveSlug } from './sessionHelpers.js';
import { clearSessionBuffer, markSessionNeedsTitle, LOCAL_OWNER, resolveChannelChat } from './channelRouter.js';
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelSessionBinding,
  MenuItem,
} from '../types/channel.js';
import { createLogger, errMsg } from '../utils/logger.js';
import { PROJECT_ROOT } from '../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const log = createLogger('CHANNEL');

// ── Shared Context Resolver ──

interface ChannelContext {
  user: Awaited<ReturnType<typeof getUser>>;
  sessionState: SessionState | null;
  slug: string | null;
}

const resolveChannelContext = async (channelType: string, channelUserId: string): Promise<ChannelContext> => {
  const user = await getUser(channelType as any, channelUserId);
  const sessionState = (user?.cruxSessionId ? smGetSession(user.cruxSessionId) : null) ?? null;
  const slug = sessionState?.username || await resolveSlug(user?.cruxUserId ?? null);
  return { user, sessionState, slug };
};

// ── Command Dispatcher ──

export const executeCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const ctx = await resolveChannelContext(msg.channelType, msg.channelUserId);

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
        { id: 'cmd:agent', title: 'Agent Device', description: 'Desktop or cloud' },
        { id: 'cmd:cancel', title: 'Cancel', description: 'Cancel queued messages' },
        { id: 'cmd:session new', title: 'New Session', description: 'Start new session' },
        { id: 'cmd:exit', title: 'Exit', description: 'Exit current session' },
      ];
      await adapter.sendMenu(msg.channelUserId, 'Crux AI - Commands', 'Tap a command or type it directly.', 'Commands', helpItems);
      break;
    }

    case 'status': {
      const chat = await effectiveChat(ctx.sessionState);
      await adapter.sendTextMessage(
        msg.channelUserId,
        generateStatusText(
          ctx.user?.status === 'approved',
          ctx.user?.cruxSessionId || null,
          chat.model || '',
          chat.provider || '',
        ),
      );
      break;
    }

    case 'projects':
      await handleProjectsCommand(msg, adapter, ctx);
      break;

    case 'sessions':
      await handleSessionsCommand(msg, adapter, ctx);
      break;

    case 'continue':
      await handleContinueCommand(cmd, msg, adapter, ctx);
      break;

    case 'exit':
      await handleExitCommand(msg, adapter);
      break;

    case 'cancel': {
      if (ctx.user?.cruxSessionId) {
        const cleared = clearSessionBuffer(ctx.user.cruxSessionId);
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
      const chat = await effectiveChat(ctx.sessionState);
      if (chat.provider && chat.model) {
        await adapter.sendTextMessage(msg.channelUserId, `*Provider:* ${chat.provider}\n*Model:* ${chat.model}`);
      } else {
        await adapter.sendTextMessage(msg.channelUserId, 'No provider/model active yet. Send a message to start a session.');
      }
      break;
    }

    case 'provider':
      await handleProviderCommand(cmd, msg, adapter, ctx);
      break;

    case 'model':
      await handleModelCommand(cmd, msg, adapter, ctx);
      break;

    case 'session': {
      if (cmd.subcommand === 'new') {
        if (ctx.user?.cruxSessionId) {
          globalState.channelSessions.delete(ctx.user.cruxSessionId);
          await bindSession(msg.channelType, msg.channelUserId, '');
        }
        await adapter.sendTextMessage(msg.channelUserId, 'New session will start with your next message.');
      } else {
        await adapter.sendTextMessage(
          msg.channelUserId,
          ctx.user?.cruxSessionId
            ? `Session ID: \`${ctx.user.cruxSessionId.substring(0, 8)}...\``
            : 'No active session. Send a message to start one.',
        );
      }
      break;
    }

    default: {
      // Match the full text first ("untitled folder") so multi-word folder
      // names resolve; fall back to the first-word match for single-word names.
      const project = matchProjectByName(unescapeCommandName(cmd.raw), ctx.slug ?? undefined)
        ?? matchProjectCommand(cmd.command, ctx.slug ?? undefined);
      if (project) {
        await handleDynamicProjectCommand(project, msg, adapter);
      } else {
        await adapter.sendTextMessage(msg.channelUserId, `Unknown command: /${cmd.command}\nType /help for available commands.`);
      }
    }
  }
};

// ── Provider / Model Commands ──

// The provider/model this chat's next message will use (auto defaults re-resolve).
const effectiveChat = async (s?: SessionState | null): Promise<{ provider: string | undefined; model: string | undefined }> =>
  s ? resolveChannelChat(s, getAllProviderKeys(s.username ?? undefined)) : { provider: undefined, model: undefined };

// Chat models a channel can switch to: the static map, or the keyless opencode Free models.
const chatModelsFor = async (provider: string, username?: string | null): Promise<string[]> =>
  provider === 'opencode' ? getOpencodeFreeModels(username) : (PROVIDER_MODEL_MAP[provider] || []);

const handleProviderCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  ctx?: ChannelContext,
): Promise<void> => {
  const { sessionState, slug: resolvedUsername } = ctx || await resolveChannelContext(msg.channelType, msg.channelUserId);
  if (!resolvedUsername) {
    await adapter.sendTextMessage(msg.channelUserId, 'Pair this chat from Crux > Settings > Remote first.');
    return;
  }
  const storedKeys = getAllProviderKeys(resolvedUsername);
  // Only chat-capable providers can be switched to — a stored deepgram
  // (speech-to-text) key is not a valid chat provider and must not be offered.
  const configuredProviders = storedKeys.map(k => k.id).filter(isChatProvider);
  // opencode's Free models need no key, so it's always offered when the list resolves.
  if ((await getOpencodeFreeModels(resolvedUsername)).length > 0) configuredProviders.push('opencode');

  if (configuredProviders.length === 0) {
    await adapter.sendTextMessage(msg.channelUserId, NO_CHAT_PROVIDER_HELP);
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

  const current = (await effectiveChat(sessionState)).provider || 'none';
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
  ctx?: ChannelContext,
): Promise<void> => {
  const { sessionState } = ctx || await resolveChannelContext(msg.channelType, msg.channelUserId);
  const { provider: currentProvider, model: currentModel } = await effectiveChat(sessionState);

  if (!currentProvider) {
    await adapter.sendTextMessage(msg.channelUserId, 'No provider active. Use /provider to set one first.');
    return;
  }

  const models = await chatModelsFor(currentProvider, sessionState?.username);

  if (cmd.subcommand) {
    const match = models.find(m => m.toLowerCase() === cmd.subcommand.toLowerCase())
      || models.find(m => m.toLowerCase().includes(cmd.subcommand.toLowerCase()));

    if (!match) {
      await adapter.sendTextMessage(msg.channelUserId, `Unknown model: "${cmd.subcommand}"\nAvailable for ${currentProvider}: ${models.join(', ')}`);
      return;
    }

    await switchModel(currentProvider, match, msg, adapter, sessionState);
    return;
  }

  if (models.length === 0) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      `"${currentProvider}" has no chat models.\nSend /provider to switch to a chat provider (e.g. google, anthropic).`,
    );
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
  const defaultModel = (await chatModelsFor(providerId, sessionState?.username))[0];
  if (!defaultModel) {
    await adapter.sendTextMessage(msg.channelUserId, `"${providerId}" is not a chat provider (no models). Pick a chat provider like google or anthropic.`);
    return;
  }

  if (!sessionState) {
    await adapter.sendTextMessage(msg.channelUserId, `No active session. Send a message first to start one, then switch provider.`);
    return;
  }

  await pinChoice(sessionState, providerId, defaultModel, storedKeys);
  await adapter.sendTextMessage(msg.channelUserId, `Switched to *${providerId}* / *${defaultModel}*`);
};

// A user's /provider or /model choice: explicit, so it beats a newly saved key,
// and persisted so /continue resumes this chat with it.
const pinChoice = async (
  sessionState: SessionState,
  providerId: string,
  modelId: string,
  storedKeys: { id: string; apiKey: string }[],
): Promise<void> => {
  const key = storedKeys.find(k => k.id === providerId);
  if (key) {
    await authenticate(sessionState, providerId, key.apiKey).catch(err => {
      log.error(`Auth failed switching to ${providerId}:`, err);
    });
  }
  sessionState.currentProvider = providerId;
  sessionState.currentModel = modelId;
  sessionState.modelExplicit = true;
  updateSession(sessionState.sessionId, { provider: providerId, model: modelId, modelExplicit: true }).catch(() => {});
};

const switchModel = async (
  providerId: string,
  modelId: string,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  sessionState: SessionState | null | undefined,
): Promise<void> => {
  if (!sessionState) {
    await adapter.sendTextMessage(msg.channelUserId, `No active session. Send a message first to start one, then switch model.`);
    return;
  }

  await pinChoice(sessionState, providerId, modelId, getAllProviderKeys(sessionState.username ?? undefined));
  await adapter.sendTextMessage(msg.channelUserId, `Switched to model: *${modelId}*`);
};

// ── Project Commands ──

const handleProjectsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  ctx?: ChannelContext,
): Promise<void> => {
  const { slug } = ctx || await resolveChannelContext(msg.channelType, msg.channelUserId);
  const projects = getRegisteredProjects(slug || undefined);

  if (projects.length === 0) {
    await adapter.sendTextMessage(msg.channelUserId, 'No projects registered. Connect a folder from the web UI first.');
    return;
  }

  // Render as a menu so users tap (Telegram/Discord) or reply with a number
  // (WhatsApp) instead of having to type the folder name — which breaks for
  // names with spaces. The `cmd:<name>` id round-trips through the button
  // bridge back into a /<name> open, matched full-name in executeCommand.
  const items: MenuItem[] = projects.map((p) => ({
    id: `cmd:${p.name}`,
    title: p.name,
    description: path.basename(p.path),
  }));

  await adapter.sendMenu(
    msg.channelUserId,
    'Registered Projects',
    `Tap a project to open it, or type its name (e.g. /${projects[0].name}).`,
    'Open',
    items,
  );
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
      await adapter.sendTextMessage(msg.channelUserId, 'Pair this chat from Crux > Settings > Remote first.');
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

    // DB context is already bound by handleIncomingMessage's runWithUserDb wrapper.
    await dbCreateSession(sessionId, 'opencode', project.path, null, cruxUsername, msg.channelType);
    markSessionNeedsTitle(sessionId);

    const storedKeys = getAllProviderKeys(cruxUsername);
    const { provider, model } = getDynamicDefaults(() => storedKeys, await getOpencodeFreeModels(cruxUsername));

    if (sessionState.client && sessionState.opencodeSession && provider && model) {
      sessionState.currentProvider = provider;
      sessionState.currentModel = model;
      const sysPrompt = generateSystemPrompt(project.path, model, provider, true);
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
      ownerCruxUserId: msg.ownerCruxUserId ?? LOCAL_OWNER,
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

// ── Session Commands ──

const handleSessionsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  ctx?: ChannelContext,
): Promise<void> => {
  try {
    const { slug } = ctx || await resolveChannelContext(msg.channelType, msg.channelUserId);
    if (!slug) {
      await adapter.sendTextMessage(msg.channelUserId, 'Pair this chat from Crux > Settings > Remote first.');
      return;
    }
    // DB context is already bound by the routeApprovedMessage wrapper.
    const sessions = await getAllSessions();

    if (sessions.length === 0) {
      await adapter.sendTextMessage(msg.channelUserId, 'No sessions found.');
      return;
    }

    const sorted = sessions
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 10);

    // Render via sendMenu so adapters that support numbered replies (WhatsApp's
    // pendingMenu, Telegram's inline keyboard, Discord's select) let the user
    // tap to resume. The button id is `cmd:continue <title>` so the existing
    // buttonId→synthetic-message bridge converts it to `/continue <title>`.
    const items = sorted.map((s) => {
      const title = s.title || 'Untitled';
      const date = new Date(s.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const mode = s.mode === 'sandbox' ? 'sandbox' : 'opencode';
      return {
        id: `cmd:continue ${title}`,
        title: `${title} (${mode}) - ${date}`,
      };
    });

    await adapter.sendMenu(
      msg.channelUserId,
      'Recent Sessions',
      'Tap a session to resume, or type /continue <title>.',
      'Resume',
      items,
    );
  } catch (err) {
    log.error('Failed to list sessions:', err);
    await adapter.sendTextMessage(msg.channelUserId, 'Failed to retrieve sessions.');
  }
};

const handleContinueCommand = async (
  cmd: ReturnType<typeof parseCommand>,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  ctx?: ChannelContext,
): Promise<void> => {
  const searchTerm = [cmd.subcommand, cmd.args].filter(Boolean).join(' ').trim();

  if (!searchTerm) {
    await adapter.sendTextMessage(msg.channelUserId, 'Usage: /continue <session title>\nExample: /continue fix login bug');
    return;
  }

  try {
    const { user: continueUser, slug: continueSlug } = ctx || await resolveChannelContext(msg.channelType, msg.channelUserId);
    if (!continueSlug) {
      await adapter.sendTextMessage(msg.channelUserId, 'Pair this chat from Crux > Settings > Remote first.');
      return;
    }
    // DB context is already bound by the routeApprovedMessage wrapper.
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

    // Bind early so messages arriving during setup queue instead of creating duplicate sessions
    await bindSession(msg.channelType, msg.channelUserId, sessionId);

    const storedKeys = getAllProviderKeys(continueSlug);
    const freeModels = await getOpencodeFreeModels(continueSlug);
    // Restore this chat's explicit /provider or /model choice, as long as the key
    // still exists and is chat-capable (or it's a keyless opencode Free model);
    // otherwise re-resolve the account default.
    let provider: string | undefined;
    let model: string | undefined;
    const restore = !!(
      match.modelExplicit && match.provider && match.model && (
        (isChatProvider(match.provider) && storedKeys.some((k) => k.id === match.provider)) ||
        (match.provider === 'opencode' && freeModels.includes(match.model))
      )
    );
    if (restore) {
      provider = match.provider!;
      model = match.model!;
    } else {
      ({ provider, model } = getDynamicDefaults(() => storedKeys, freeModels));
    }

    if (!provider || !model) {
      await adapter.sendTextMessage(msg.channelUserId, NO_CHAT_PROVIDER_HELP);
      return;
    }

    const sessionState = await smCreateSession({
      sessionId,
      userId: continueUser?.cruxUserId || '',
      username: continueSlug,
      folderPath: isSandbox ? null : match.folderPath,
      sandboxMode: isSandbox,
      sandboxPath: isSandbox ? (match.sandboxPath ?? undefined) : undefined,
      provider,
      model,
    });
    sessionState.modelExplicit = restore;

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
      ownerCruxUserId: msg.ownerCruxUserId ?? LOCAL_OWNER,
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

// ── MCP Command ──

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

    // Channels stay single-active — UI is too constrained for multi-pick.
    // Disconnect anything else currently selected before connecting the new one.
    for (const prevMcpId of Array.from(sessionState.activeMcpIds)) {
      if (prevMcpId === mcpId) continue;
      try {
        await client.mcp.disconnect({ path: { name: prevMcpId } });
      } catch { /* ignore */ }
      sessionState.connectedMcpIds.delete(prevMcpId);
      sessionState.activeMcpIds.delete(prevMcpId);
    }

    // Use per-session check (not DB) — each OpenCode server is fresh and
    // needs client.mcp.add() even if the user connected this MCP before
    if (!sessionState.connectedMcpIds.has(mcpId)) {
      await registerMCPWithSession(client, mcpId, authConfig, channelUserId);
    }

    await client.mcp.connect({ path: { name: mcpId } });

    sessionState.activeMcpIds.add(mcpId);
    sessionState.connectedMcpIds.add(mcpId);
    await markConnectorConnected(channelUserId, mcpId);

    // Notify the AI that new tools are available (matches web flow)
    const opcSessionId = sessionState.opencodeSession?.id;
    if (opcSessionId) {
      let toolList = '';
      try {
        const result = await client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter((t: string) => t.startsWith(`mcp_${mcpId}_`) || t.startsWith(`${mcpId}_`));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable tools:\n${mcpTools.map((t: string) => `- ${t}`).join('\n')}`;
        }
      } catch { /* tool.ids() is experimental */ }

      await client.session.prompt({
        path: { id: opcSessionId },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: `[System] MCP "${authConfig.name}" has been connected. You now have access to ${authConfig.name} tools.${toolList}\nUse these tools when the user asks for ${authConfig.name}-related tasks.` }],
        },
      }).catch((err: unknown) => {
        log.warn(`Failed to notify agent of MCP connect: ${errMsg(err)}`);
      });
    }

    await adapter.sendTextMessage(msg.channelUserId, `Connected MCP: *${authConfig.name}*`);
    log.info(`MCP connected: ${mcpId} for session ${sessionState.sessionId}`);
  } catch (err: unknown) {
    log.error(`Failed to connect MCP ${mcpId}: ${errMsg(err)}`);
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
            // Run the google-workspace dist/start.cjs bundle via the current
            // Node-capable binary (Electron with ELECTRON_RUN_AS_NODE in
            // packaged installs, system node in dev).
            command: [process.execPath, path.resolve(PROJECT_ROOT, 'google-workspace', 'dist', 'start.cjs')],
            enabled: true,
            environment: {
              ELECTRON_RUN_AS_NODE: '1',
              GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
              GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
            },
          },
        },
      });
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
      applyMcpSchemaProxy(mcpId, enableConfig);
      await client.mcp.add({ body: { name: mcpId, config: enableConfig } });
      log.debug(`Registered ${mcpId} MCP (generic)`);
    }
  } catch (err) {
    log.warn(`MCP registration for ${mcpId} (may already exist):`, err);
  }
};
