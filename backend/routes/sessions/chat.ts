// routes/sessions/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../../state.js';
import { sendSSE } from '../../services/sse.js';
import { relayChatToCloud, registerPendingCloudChat, cancelPendingCloudChat } from '../../services/cloud/remoteChatRelay.js';
import {
  getSession,
  createSession,
  addMessages,
  updateAssistantMessage,
  updateSession,
} from '../../services/storage/database.js';
import { ensureUserDataDir } from '../../services/storage/storage.js';
import { generateTitle } from '../../services/ai/titleGenerator.js';
import { buildMarkdownMemoryPrompt, ensureMarkdownMemoryFiles } from '../../services/memory/markdownMemory.js';
import { getImageAsBase64, getUploadedImage } from '../upload.js';
import type { ChatImage } from '../../types/routes.js';
import { hasProviderKey, getProviderKey, getAllProviderKeys, KEYLESS_PROVIDERS } from '../../services/storage/apiKeys.js';
import { isSubscriptionConnected } from '../../services/storage/subscriptions.js';
import { isLocalProvider, getLocalEndpoint } from '../../services/storage/localEndpoints.js';
import { hasCustomPlugins } from '../../services/plugins/customPlugins.js';
import { isLocalEndpointReachable } from '../../services/providers/localModels.js';
import { authenticate } from '../../services/session/opencode.js';
import {
  getSession as smGetSession,
  claimBootSession,
  reassignSessionId,
  createSession as smCreateSession,
  canCreateNewSession,
} from '../../services/session/sessionManager.js';
import { startEventListener } from '../../listeners/index.js';
import { handleSessionIdle, armNoProgressWatchdog } from '../../listeners/sessionHandlers.js';
import { resolveAllBashApprovals } from '../../listeners/bashApproval.js';
import { generateSandboxSystemPrompt, generateSystemPrompt, generateLocalSystemPrompt } from '../../services/session/systemPrompt.js';
import { runFencedAgentLoop } from '../../services/session/fencedAgentLoop.js';
import { buildConversationReplay } from '../../services/session/contextReplay.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import { getAgentIds, getAgentDefinition } from '../../config/agentRegistry.js';
import {
  isChromeBrowserMcp,
} from '../../services/mcp/chromeBrowserMcp.js';
import {
  releaseBrowserControl,
} from '../../services/mcp/browserControlLock.js';
import {
  reconcileActiveMcps,
  connectMcpIfNeeded,
  buildActiveConnectorsPrompt,
  buildAvailableConnectorsPrompt,
} from '../../services/mcp/sessionMcp.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { event } from '../../services/analytics/index.js';
import { createBreakdown, countToolTokens } from '../../utils/tokenEstimator.js';
import { buildError } from '../../utils/errors/buildError.js';
import { VALIDATION, AUTH, SESSION, NETWORK } from '../../utils/errors/codes.js';
import type { SessionState } from '../../state.js';
import fs from 'fs';
import os from 'os';
import path from 'path';

const log = createLogger('CHAT');

// Curated tool surface for tool-capable local models. Small models (~8B and
// under) mis-handle large tool catalogs — malformed calls and loops rise with
// schema count — and every schema is prefill cost on every agent round. Core
// file/shell/web/memory tools stay on; the heavy/niche tail is disabled.
// MUST be a denylist: a `'*': false` wildcard wins over specific re-enables —
// opencode then sends ZERO tools (verified by proxying the provider request).
// Skipped when the user explicitly attaches MCPs (opt-in to a bigger surface).
const LOCAL_TOOL_DENYLIST: Record<string, boolean> = {
  task: false,
  todowrite: false,
  question: false,
  patch: false,
  skill: false,
  skill_manage: false,
  use_skill: false,
  find_skills: false,
  generate_image: false,
  render_visualization: false,
  analyze_media: false,
  web_search_images: false,
  use_connector: false,
  stop_connector: false,
  find_connectors: false,
};

// If fetch to OpenCode fails, give it this long to recover before force-idling the session
const FETCH_FAILED_WATCHDOG_MS = 90_000;



interface ChatBody {
  message: string;
  images?: ChatImage[];  // Array of uploaded image references
  agent?: string;
  model?: string;
  provider?: string;
  sessionId: string;
  // MCPs the user has selected for this turn. Each one's tools become
  // available to the LLM; unselected (but connected) MCPs cost zero tokens.
  mcpIds?: string[];
  imageModel?: string;  // 'gemini' | 'openai' - user's preferred image gen model
  variant?: string;     // Reasoning effort level - passed to OpenCode session.prompt()
  runtime?: 'local' | 'cloud'; // Where to run this chat; only honored when the session row is first created
  bashMode?: 'no_access' | 'full_access'; // Per-session bash gate (desktop/overlay). Re-asserted each turn so a re-spawned session keeps the user's choice; defaults to no_access.
  surface?: 'overlay' | 'desktop'; // Which UI sent the turn; overlay build turns are remapped to the quick-actions assistant agent
}

// Overlay typed sends run this action-oriented primary agent (.agents/assistant/)
// instead of opencode's stock coding build agent, when it is registered.
const OVERLAY_ASSISTANT_AGENT = 'assistant';

async function buildPromptParts(
  message: string,
  images?: ChatImage[],
  username?: string,
): Promise<Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }>> {
  const parts: Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }> = [];

  const imageUploads: ChatImage[] = [];
  const fileUploads: { name: string; sandboxPath: string }[] = [];
  const mediaUploads: { name: string; path: string; mediaType: 'video' | 'audio' }[] = [];

  if (images && images.length > 0) {
    for (const img of images) {
      const uploaded = getUploadedImage(img.id, username);
      if (!uploaded) continue;

      if (uploaded.isVideo || uploaded.isAudio) {
        // Video/audio file — agent will use analyze_media tool
        mediaUploads.push({
          name: uploaded.originalName,
          path: uploaded.sandboxFilePath || uploaded.path,
          mediaType: uploaded.isVideo ? 'video' : 'audio',
        });
      } else if (!uploaded.isImage && uploaded.sandboxFilePath) {
        // Non-image file already in sandbox — agent can access it directly
        fileUploads.push({ name: uploaded.originalName, sandboxPath: uploaded.sandboxFilePath });
      } else {
        imageUploads.push(img);
      }
    }
  }

  const hasImages = imageUploads.length > 0;
  const hasMedia = mediaUploads.length > 0;

  if (hasImages) {
    for (const img of imageUploads) {
      const imageData = await getImageAsBase64(img.id, username);

      if (imageData) {
        parts.push({
          type: 'file',
          url: `data:${imageData.mimeType};base64,${imageData.data}`,
          name: img.name || `image-${img.id}`,
          mime: imageData.mimeType,
        });

        log.debug(`Added image: ${img.id} (${imageData.mimeType})`);
      } else {
        log.warn(`Failed to load image: ${img.id}`);
      }
    }
  }

  let textMessage = message;

  if (hasImages) {
    const imageCount = imageUploads.length;
    const imageText = imageCount === 1
      ? "I've attached an image above that you can see directly in this message."
      : `I've attached ${imageCount} images above that you can see directly in this message.`;

    const imagePathLines: string[] = [];
    const imageIdLines: string[] = [];
    for (const img of imageUploads) {
      const uploaded = getUploadedImage(img.id, username);
      if (uploaded) {
        imagePathLines.push(`The uploaded image file is available at: ./${uploaded.originalName}`);
      }
      // Stable handle for generate_image's input_image_ids — lets the model
      // edit/reference the user's upload by ID without ever holding base64.
      imageIdLines.push(`[image_id: ${img.id}]`);
    }
    const imagePathInfo = imagePathLines.length > 0
      ? `\n\n${imagePathLines.join('\n')}\nIf you need to use this file (e.g., embed in a document, copy, convert), use the path above.`
      : '';
    const imageIdInfo = imageIdLines.length > 0
      ? `\n\nImage IDs (pass to generate_image's input_image_ids to edit/reference these images):\n${imageIdLines.join('\n')}`
      : '';

    textMessage = `${imageText} Please analyze the image(s) directly - they are already visible to you in this message.${imagePathInfo}${imageIdInfo}\n\nUser message: ${message}`;
  }

  // Agent uses analyze_media tool for these files
  if (hasMedia) {
    const mediaList = mediaUploads.map(media => `- ${media.name} (${media.mediaType}, path: ${media.path})`).join('\n');
    textMessage += `\n\nThe user has uploaded the following media file(s):\n${mediaList}\nUse the analyze_media tool with the file path to analyze these files.`;
  }

  if (fileUploads.length > 0) {
    const fileList = fileUploads.map(file => `- ${file.name} (at ${file.sandboxPath})`).join('\n');
    textMessage += `\n\nThe following files have been uploaded to your working directory:\n${fileList}\nYou can read and work with these files directly.`;
  }

  parts.push({ type: 'text', text: textMessage });

  return parts;
}

interface CancelBody {
  sessionId: string;
}

export const cancelRoute = async (req: FastifyRequest<{ Body: CancelBody }>, reply: FastifyReply) => {
  const { sessionId } = req.body;

  if (!sessionId) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  const sessionState = smGetSession(sessionId);
  if (!sessionState || !sessionState.client || !sessionState.opencodeSession?.id) {
    // 404s on cancel are usually a client race (cancel arrives after session ended) — debug-level diagnostic
    log.debug(`Cancel 404 - sessionId=${sessionId}, found=${!!sessionState}, client=${!!sessionState?.client}, opcSession=${!!sessionState?.opencodeSession}, opcId=${sessionState?.opencodeSession?.id || 'null'}`);
    log.debug(`Active sessions: [${Array.from(globalState.sessions.keys()).join(', ')}]`);
    return reply.code(404).send({ error: 'No active session found' });
  }

  // Ownership guard: only the session's owner may abort its turn.
  const cancelUserId = (req as any).authUser?.id;
  if (sessionState.userId && cancelUserId && sessionState.userId !== cancelUserId) {
    return reply.code(403).send({ error: 'Access denied' });
  }

  try {
    sessionState.wasCancelled = true;
    // Deny any bash command still awaiting approval — the turn is being aborted.
    resolveAllBashApprovals(sessionState, 'deny');
    await sessionState.client.session.abort({
      path: { id: sessionState.opencodeSession.id },
    });
    releaseBrowserControl('desktop', sessionId);
    log.debug(`Cancelled generation for session: ${sessionId}`);
    return { success: true };
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.error(`Cancel error: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};

interface CompactBody {
  sessionId: string;
  providerID?: string;
  modelID?: string;
}

// Manually trigger an opencode conversation summary (compaction). opencode runs
// it as an assistant turn that emits a `compaction` part, so the inline
// "Compaction" step (agent_compaction SSE) surfaces automatically — same path
// as auto-compaction. Mirrors cancelRoute's session lookup.
export const compactRoute = async (req: FastifyRequest<{ Body: CompactBody }>, reply: FastifyReply) => {
  const { sessionId, providerID, modelID } = req.body;

  if (!sessionId) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  const sessionState = smGetSession(sessionId);
  if (!sessionState || !sessionState.client || !sessionState.opencodeSession?.id) {
    log.debug(`Compact 404 - sessionId=${sessionId}, found=${!!sessionState}, client=${!!sessionState?.client}, opcId=${sessionState?.opencodeSession?.id || 'null'}`);
    return reply.code(404).send({ error: 'No active session found' });
  }

  // Ownership guard: only the session's owner may summarize/compact it.
  const compactUserId = (req as any).authUser?.id;
  if (sessionState.userId && compactUserId && sessionState.userId !== compactUserId) {
    return reply.code(403).send({ error: 'Access denied' });
  }

  const provider = providerID || sessionState.currentProvider;
  const model = modelID || sessionState.currentModel;
  if (!provider || !model) {
    return reply.code(400).send({ error: 'No model selected for this session' });
  }

  try {
    await sessionState.client.session.summarize({
      path: { id: sessionState.opencodeSession.id },
      body: { providerID: provider, modelID: model },
    });
    log.info(`Compaction requested for session: ${sessionId} (${provider}/${model})`);
    return { success: true };
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.error(`Compact error: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};

export const chatRoute = async (req: FastifyRequest<{ Body: ChatBody }>, reply: FastifyReply) => {
  const {
    message,
    images,
    sessionId,
    agent: requestedAgent = 'build',
    model,
    provider,
    mcpIds = [],
    imageModel,
    variant,
    runtime = 'local',
    bashMode,
    surface,
  } = req.body;

  const agent = surface === 'overlay' && requestedAgent === 'build' && getAgentIds().has(OVERLAY_ASSISTANT_AGENT)
    ? OVERLAY_ASSISTANT_AGENT
    : requestedAgent;
  if (agent !== requestedAgent) {
    log.info(`Overlay surface: agent ${requestedAgent} -> ${agent} for session ${sessionId}`);
  } else if (surface === 'overlay') {
    // Overlay send that did NOT remap — the assistant agent is missing from
    // the registry or a non-build mode was requested. Loud, greppable.
    log.warn(`Overlay surface: keeping agent ${requestedAgent} (assistant registered: ${getAgentIds().has(OVERLAY_ASSISTANT_AGENT)})`);
  }

  if (!sessionId) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  const hasImages = images && images.length > 0;
  if ((!message || message.trim() === '') && !hasImages) {
    return reply.code(400).send({ error: 'Message or images required' });
  }

  if (!provider || !model) {
    return reply.code(400).send(buildError(VALIDATION.PROVIDER_MODEL_REQUIRED));
  }

  const chatSlug = (req as any).authUser?.slug;
  // The authed user's cruxUserId — stamped onto early-return error/idle events
  // and the pending cloud-chat record so the events.ts per-user filter can
  // attribute them to their owner even before a session exists in the live map.
  const chatOwnerId = (req as any).authUser?.id as string | undefined;
  // opencode Zen/Go (first-party gateway) are always allowed past the key gate
  // (see KEYLESS_PROVIDERS): free cost-0 models work with no key, and paid models
  // return a clear "add a payment method" error at request time rather than here.
  // Authorization for a provider otherwise comes from any of three sources:
  //   • a saved API key (BYOK),
  //   • a saved local endpoint id (Ollama etc. — keyless by design),
  //   • a connected OAuth subscription (ChatGPT / Copilot / Grok — token, no key).
  if (
    !KEYLESS_PROVIDERS.has(provider) &&
    !hasProviderKey(provider, chatSlug) &&
    !isLocalProvider(provider, chatSlug) &&
    !isSubscriptionConnected(provider, chatSlug)
  ) {
    return reply.code(400).send(buildError(AUTH.KEY_MISSING, `API key not configured for ${provider}`));
  }

  // Tool-capable local models run the FULL opencode harness — Ollama endpoints
  // are served via the native provider with a real num_ctx (modelConfig.ts), so
  // the standard prompt stack fits. Models without tool support drop to lean
  // chat mode instead: compact system prompt, no memory/connector injections,
  // tool schemas stripped (Ollama hard-errors when tools hit a non-tool model).
  const localEndpoint = getLocalEndpoint(provider, chatSlug);
  const localModelInfo = localEndpoint?.models.find((m) => m.id === model);
  const leanLocalChat = !!localEndpoint && !localModelInfo?.toolCall;

  if (!getAgentIds().has(agent)) {
    return reply.code(400).send(buildError(VALIDATION.INVALID_AGENT, `Invalid agent: "${agent}"`));
  }

  if (chatSlug) {
    ensureUserDataDir(chatSlug);
    ensureMarkdownMemoryFiles(chatSlug);
    // DB context is already bound by the global onRequest hook (server.ts).
  }

  // ── Cloud runtime: relay to the paired cloud device instead of running
  // OpenCode locally. The session's stored runtime wins; a brand-new chat
  // trusts the request body. The cloud runs the turn and the reply streams
  // back through the desktop's bridge consumer (handleRemoteChatReplyOnDesktop).
  {
    const existingForRuntime = await getSession(sessionId);
    const effectiveRuntime = existingForRuntime?.runtime ?? runtime;
    if (effectiveRuntime === 'cloud') {
      // The cloud device has no local model server — local providers (Ollama
      // etc.) only exist on this machine. Reject rather than relay a turn that
      // would fail with provider-not-found on the cloud side.
      if (localEndpoint) {
        sendSSE('error', {
          sessionId,
          message: `${localEndpoint.name} runs only on this computer. Pick a cloud model (Gemini, OpenAI, …) to chat on Crux Cloud.`,
          ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }),
        });
        sendSSE('session_idle', { idle: true, sessionId, ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }) });
        return reply.send({ status: 'local_model_on_cloud' });
      }
      // The opencode family (opencode / opencode-go / the synthetic opencode-free)
      // runs through the local opencode runtime — cloud devices don't provision
      // the opencode Zen/Go/Free gateway. Reject rather than relay a turn that
      // would fail with an opaque 400 on the cloud side. startsWith so any
      // un-remapped synthetic id is covered too (old clients can still send these).
      if (provider.startsWith('opencode')) {
        sendSSE('error', {
          sessionId,
          message: `opencode models run on your device and aren't available in cloud chats. Pick a cloud provider model, or switch this chat to local.`,
          ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }),
        });
        sendSSE('session_idle', { idle: true, sessionId, ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }) });
        return reply.send({ status: 'opencode_on_cloud' });
      }
      if (!existingForRuntime) {
        try {
          await createSession(sessionId, 'sandbox', null, null, chatSlug || null, null, 'cloud');
        } catch { /* race: another request inserted the row first */ }
      }
      const userMessageId = `user-${Date.now()}`;
      const assistantMessageId = `assistant-${Date.now()}`;
      await addMessages(sessionId, [
        {
          id: userMessageId,
          role: 'user',
          content: message,
          ...(hasImages && { images: images!.map((img) => ({ id: img.id, name: img.name })) }),
        },
        { id: assistantMessageId, role: 'assistant', finalText: '', parts: [] },
      ]);
      const requestId = `rc-${Date.now()}-${userMessageId}`;
      registerPendingCloudChat(requestId, { sessionId, assistantMessageId, username: chatSlug || '', ownerCruxUserId: chatOwnerId || '' });
      const { delivered, reason } = await relayChatToCloud({ requestId, sessionId, message, model, provider, images });
      if (!delivered) {
        cancelPendingCloudChat(requestId);
        sendSSE('error', {
          sessionId,
          message: reason === 'cloud-offline'
            ? 'Your Crux Cloud is offline. Start your cloud device and try again.'
            : 'Could not reach your Crux Cloud.',
          ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }),
        });
        sendSSE('session_idle', { idle: true, sessionId, ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }) });
        return reply.send({ status: 'cloud_unreachable', reason });
      }
      return reply.send({ status: 'relayed', runtime: 'cloud' });
    }
  }

  // Local endpoints (Ollama/LM Studio) run on the user's own machine — if the
  // server is down we'd otherwise spawn an opencode process and only fail deep
  // in the turn with a generic banner. Check reachability first and fail fast
  // with a precise, actionable message. Covers both the fenced and opencode
  // local paths since it runs before either.
  if (localEndpoint) {
    const reachable = await isLocalEndpointReachable(localEndpoint.baseUrl);
    if (!reachable) {
      sendSSE('error', {
        sessionId,
        message: `Can't reach ${localEndpoint.name} at ${localEndpoint.baseUrl}. Make sure it's running, then try again.`,
        ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }),
      });
      sendSSE('session_idle', { idle: true, sessionId, ...(chatOwnerId && { ownerCruxUserId: chatOwnerId }) });
      return reply.send({ status: 'local_unreachable' });
    }
  }

  // ── Session Resolution ──
  let activeState = smGetSession(sessionId);

  // Ownership guard: a live session resolved from the process-global map must
  // belong to the caller. Without this a tenant could hijack another tenant's
  // running session by supplying its id — adopting its activeState below and
  // reassigning userId to themselves. Unowned (boot/pre-warm) sessions have no
  // userId yet and fall through to be claimed normally.
  const callerId = (req as any).authUser?.id;
  if (activeState && activeState.userId && callerId && activeState.userId !== callerId) {
    return reply.code(403).send({ error: 'Access denied' });
  }

  if (!activeState) {
    // No running server for this sessionId. Two cases:
    // 1) Unadopted boot server (no DB record) → adopt it
    // 2) All servers are already adopted → spawn a new one

    // A resumed session already has files in its stored sandbox. Reuse it so the
    // new turn writes ALONGSIDE the existing files instead of spawning a fresh
    // throwaway sandbox (which strands the originals — the bug that made
    // cloud-mode sessions "lose" their earlier files on the next message; local
    // dodges it via the resume route, which already reuses the sandbox).
    const priorSession = await getSession(sessionId);
    const priorSandbox = priorSession?.sandboxPath ?? null;

    // Skip boot-adopt for resumed sessions: the pre-warmed boot server has a
    // DIFFERENT sandbox, so adopting it would strand the session's files too.
    // claimBootSession atomically grabs and clears the boot pointer so concurrent
    // requests can't race to adopt the same server across await boundaries.
    // Local chats also skip boot-adopt: the pre-warmed server's config predates
    // any just-saved local endpoint (provider missing → prompt fails), and its
    // injected 13KB sandbox prompt alone overflows a local model's context.
    // Custom plugins skip boot-adopt for the same staleness reason: plugins load
    // at spawn time from the frozen OPENCODE_CONFIG_CONTENT, so a boot server
    // started before the user added a plugin would never expose its tools. A
    // fresh spawn rebuilds the config and includes them.
    const userHasPlugins = hasCustomPlugins(chatSlug);
    // Pass callerId so a boot server pre-warmed for a DIFFERENT tenant is not
    // adopted here (it carries that tenant's provider keys/OAuth + sandbox);
    // claimBootSession returns undefined on owner mismatch and we fall through
    // to spawn a fresh server for the caller (Case 2 below).
    const bootSession = (priorSandbox || localEndpoint || userHasPlugins) ? null : claimBootSession(callerId);

    if (bootSession) {
      const bootHasDb = await getSession(bootSession.sessionId);

      if (!bootHasDb) {
        // Unadopted boot server — adopt it with this session's UUID
        reassignSessionId(bootSession.sessionId, sessionId);
        activeState = smGetSession(sessionId)!;
        log.info(`Adopted boot server as session: ${sessionId} (folder: ${activeState.sandboxPath})`);

        if (!activeState.eventAbortController) {
          startEventListener(activeState).catch((err) => {
            log.error(`Failed to start adopted boot listener for ${sessionId}:`, err);
          });
        }

        // Insert the DB row now so file-listing / ownership checks have a
        // user_id to verify against. Without this, /api/sessions/:id/files
        // returns 403 ("file owner missing") on adopted sessions until the
        // first message gets persisted.
        try {
          await createSession(sessionId, 'sandbox', null, activeState.sandboxPath, chatSlug || null, null, runtime);
        } catch (err) {
          // Race: another concurrent request may have inserted the row first.
          // Fail-soft — the row exists, that's all we cared about.
          log.debug(`createSession on boot-adopt skipped: ${(err as Error)?.message}`);
        }

        if (activeState.client) {
          await reconcileActiveMcps(activeState, mcpIds);
          for (const id of mcpIds) {
            if (isChromeBrowserMcp(id)) continue;
            try {
              await connectMcpIfNeeded(activeState, id);
            } catch (err) {
              log.warn(`Failed to connect MCP ${id}:`, err);
            }
          }
        }
      }
    }

    // Case 2: Need a new server
    if (!activeState) {
      if (!canCreateNewSession()) {
        return reply.code(503).send(buildError(SESSION.LIMIT));
      }

      log.info(`Spawning new OpenCode server for session: ${sessionId}`);
      try {
        const chatUserId = (req as any).authUser?.id || '';
        const chatUsername = (req as any).authUser?.slug || '';
        const newState = await smCreateSession({
          sessionId,
          userId: chatUserId,
          username: chatUsername,
          sandboxMode: true,
          provider,
          model,
          // Reuse the resumed session's sandbox so earlier files aren't stranded.
          sandboxPath: priorSandbox ?? undefined,
          // Desktop-app / overlay chat: gate bash behind Allow/Deny approval.
          gateBash: true,
        });

        if (newState.client && newState.opencodeSession) {
          const storedKeys = getAllProviderKeys(chatSlug);
          const firstProvider = storedKeys.length > 0 ? storedKeys[0].id : provider;
          const defaultModel = getDefaultModelForProvider(firstProvider) || model;
          const sandboxPrompt = leanLocalChat
            ? generateLocalSystemPrompt()
            : generateSandboxSystemPrompt(newState.sandboxPath, defaultModel, firstProvider);
          await newState.client.session.prompt({
            path: { id: newState.opencodeSession.id },
            body: { noReply: true, parts: [{ type: 'text', text: sandboxPrompt }] },
          });
          log.debug(`System prompt injected for new session: ${sessionId}`);

          const existingDbSession = await getSession(sessionId);
          if (existingDbSession && existingDbSession.messages.length > 0) {
            const conversationContext = buildConversationReplay(existingDbSession.messages);
            await newState.client.session.prompt({
              path: { id: newState.opencodeSession.id },
              body: { noReply: true, parts: [{ type: 'text', text: conversationContext }] },
            });
            log.debug(`Conversation context injected (${existingDbSession.messages.length} messages)`);
          }
        }

        startEventListener(newState);

        if (newState.client) {
          await reconcileActiveMcps(newState, mcpIds);
          for (const id of mcpIds) {
            if (isChromeBrowserMcp(id)) continue;
            try {
              await connectMcpIfNeeded(newState, id);
            } catch (err) {
              log.warn(`Failed to connect MCP ${id}:`, err);
            }
          }
        }

        activeState = newState;
      } catch (err) {
        log.error(`Failed to spawn server for ${sessionId}:`, err);
        return reply.code(503).send({ error: 'Failed to start OpenCode server. Please try again.' });
      }
    }
  }

  if (!activeState || !activeState.client || !activeState.opencodeSession?.id) {
    return reply.code(503).send({ error: 'OpenCode server is starting up. Please try again in a moment.' });
  }

  const providerKey = getProviderKey(provider, chatSlug);
  if (providerKey && activeState.client) {
    try {
      await authenticate(activeState, provider, providerKey);
    } catch (err) {
      log.error(`Failed to authenticate ${provider}:`, err);
    }
  }

  try {
    let session = await getSession(sessionId);
    const isFirstMessage = !session || session.messages.length === 0;

    if (!session) {
      const mode = activeState.isSandboxMode ? 'sandbox' : 'opencode';
      // Wrap createSession so a failing INSERT surfaces with a clear cause
      // instead of a downstream "Session not found" with no clue why.
      try {
        session = await createSession(sessionId, mode, activeState.folderPath, activeState.sandboxPath, activeState.username, null, runtime);
      } catch (err) {
        log.error(`Failed to create DB session row for ${sessionId}:`, err);
        throw err;
      }
      log.debug(`Created new ${mode} DB session: ${sessionId}`);

      event.record('session.created', {
        mode,
        source: 'main',
      }, {
        user_id: activeState.userId,
        session_id: sessionId,
      });

      // Store OpenCode session ID and projectID for resumption (fire-and-forget, non-critical)
      if (activeState.opencodeSession) {
        const opencodeProjectId = (activeState.opencodeSession as any).projectID || null;
        updateSession(sessionId, {
          opencodeSessionId: activeState.opencodeSession.id,
          opencodeProjectId,
        }).catch(err => {
          log.error(`Failed to link OpenCode session:`, err);
        });
        log.debug(`Linked to OpenCode session: ${activeState.opencodeSession.id}, projectId: ${opencodeProjectId}`);
      }
    }

    if (activeState.isSandboxMode && activeState.sandboxPath) {
      fs.mkdirSync(activeState.sandboxPath, { recursive: true });
    }

    // Copy uploaded files to sandbox if they weren't copied during upload
    // (happens when files are uploaded before session exists, e.g., new chat)
    // Keep the persistent copy in uploads dir so images survive sandbox cleanup.
    if (activeState.isSandboxMode && activeState.sandboxPath && images && images.length > 0) {
      for (const img of images) {
        const uploaded = getUploadedImage(img.id, chatSlug);
        if (uploaded && !uploaded.sandboxFilePath) {
          const sandboxFilePath = path.join(activeState.sandboxPath, uploaded.originalName);
          fs.copyFileSync(uploaded.path, sandboxFilePath);
          uploaded.sandboxFilePath = sandboxFilePath;
          // Note: do NOT re-derive isImage/isVideo/isAudio from mimeType here —
          // ffprobe already set them correctly during upload (e.g., audio-only .mp4 files).
          log.debug(`Deferred sandbox copy: ${sandboxFilePath}`);
        }
      }
    }

    activeState.userId = (req as any).authUser?.id || activeState.userId;
    // Re-assert the per-session bash gate from the client each turn. This keeps a
    // re-spawned session (backend restart / boot adoption) honouring the user's
    // choice; only meaningful for gated (desktop/overlay) sessions.
    if (bashMode && activeState.bashGated) {
      activeState.bashMode = bashMode;
    }
    const modelChanged = activeState.currentModel !== model || activeState.currentProvider !== provider;
    activeState.currentModel = model;
    activeState.currentProvider = provider;
    if (imageModel) {
      activeState.currentImageModel = imageModel;
      // Key the temp file on spawnSessionId — the child reads it via CRUX_SESSION_ID
      // env var which is frozen at spawn time. After boot-server adoption, the live
      // `sessionId` no longer matches the env, so writing to `${sessionId}.txt` would
      // land at a path the child never looks at, silently falling back to 'gemini'.
      // The child reads this from os.tmpdir() keyed on CRUX_SESSION_ID
      // (== spawnSessionId), so the path scheme is fixed. Restrict perms to
      // 0o600 so other local users on a shared host can't read the preference
      // out of a world-readable /tmp; chmod tightens any file left world-
      // readable by an earlier write.
      const imageModelPath = path.join(os.tmpdir(), `crux-imagemodel-${activeState.spawnSessionId}.txt`);
      fs.writeFileSync(imageModelPath, imageModel, { encoding: 'utf-8', mode: 0o600 });
      fs.chmodSync(imageModelPath, 0o600);
    }

    if (modelChanged && activeState.client && activeState.opencodeSession) {
      const updatedPrompt = leanLocalChat
        ? generateLocalSystemPrompt()
        : activeState.isSandboxMode
          ? generateSandboxSystemPrompt(activeState.sandboxPath, model, provider)
          : generateSystemPrompt(activeState.folderPath!, model, provider);

      activeState.client.session.prompt({
        path: { id: activeState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: updatedPrompt }] },
      }).catch(err => {
        log.error(`System prompt re-injection failed:`, err);
      });
      log.debug(`System prompt re-injected for model change: ${provider}/${model}`);
    }

    const userMessageId = `user-${Date.now()}`;
    const assistantMessageId = `assistant-${Date.now()}`;
    await addMessages(sessionId, [
      {
        id: userMessageId,
        role: 'user',
        content: message,
        ...(images && images.length > 0 && {
          images: images.map(img => ({ id: img.id, name: img.name }))
        }),
      },
      {
        id: assistantMessageId,
        role: 'assistant',
        finalText: '',
        parts: [],
      },
    ]);

    if (activeState.client) {
      await reconcileActiveMcps(activeState, mcpIds);
      for (const id of mcpIds) {
        try {
          await connectMcpIfNeeded(activeState, id);
        } catch (err) {
          if (isChromeBrowserMcp(id)) {
            const message = errMsg(err);
            return reply.code(400).send({
              error: 'browser_unavailable',
              message,
            });
          }
          log.warn(`Failed to connect MCP ${id}:`, err);
        }
      }
    }

    // Per-message firehose — fires on every user prompt. Same data is captured by the
    // chat.sent event below for analytics. Keep at debug so prod stdout stays clean.
    log.debug(`Sending prompt to ${activeState.opencodeSession.id} with model: ${provider}/${model}, agent: ${agent}, images: ${images?.length || 0}`);

    // Analytics: track every chat send (no message content, only metadata)
    event.record('chat.sent', {
      provider,
      model,
      agent,
      source: 'main',
      images: images?.length || 0,
      mcp_ids: mcpIds.length > 0 ? mcpIds : null,
      is_first_message: isFirstMessage,
    }, {
      user_id: activeState.userId || null,
      session_id: sessionId,
    });

    if (isFirstMessage) {
      const titleInput = message?.trim()
        ? message
        : `[Uploaded ${images?.length || 1} image(s)]`;
      generateTitle(titleInput, chatSlug, provider, model).then(async (title) => {
        await updateSession(sessionId, { title });
        sendSSE('session_updated', { sessionId, title });
      });
    }

    const parts = await buildPromptParts(message, images, chatSlug);

    let currentSystemPrompt = leanLocalChat
      ? generateLocalSystemPrompt()
      : activeState.isSandboxMode
        ? generateSandboxSystemPrompt(activeState.sandboxPath, model, provider)
        : generateSystemPrompt(activeState.folderPath!, model, provider);

    // Lean mode skips memory/connector noReply injections — every injected
    // message rides in history forever, and non-tool models can't act on them.
    const markdownMemoryPrompt = leanLocalChat ? '' : buildMarkdownMemoryPrompt(chatSlug);
    if (markdownMemoryPrompt) {
      currentSystemPrompt = `${currentSystemPrompt}\n\n${markdownMemoryPrompt}`;
      if (
        activeState.client &&
        activeState.opencodeSession?.id &&
        activeState.lastMarkdownMemoryPrompt !== markdownMemoryPrompt
      ) {
        await activeState.client.session.prompt({
          path: { id: activeState.opencodeSession.id },
          body: { noReply: true, parts: [{ type: 'text', text: markdownMemoryPrompt }] },
        });
        activeState.lastMarkdownMemoryPrompt = markdownMemoryPrompt;
        log.debug(`Markdown memory injected for session ${sessionId}`);
      }
    }

    // Live list of connectors already active in this chat. reconcileActiveMcps
    // (above) keeps activeMcpIds in sync with the user's plus-menu selection
    // every turn, so this always reflects current state — including mid-chat
    // changes. Re-inject only when it changes, mirroring the markdown-memory
    // pattern, so the model stops re-running find_connectors/use_connector for
    // connectors that are already plugged in.
    let activeConnectorsPrompt = leanLocalChat ? '' : buildActiveConnectorsPrompt(activeState);
    // Overlay turns also learn which CONNECTED connectors are one use_connector
    // away, so "compose a mail" activates gmail directly instead of a discovery
    // detour (or a wrong "I cannot access email").
    if (surface === 'overlay' && !leanLocalChat && chatOwnerId) {
      const availableConnectorsPrompt = await buildAvailableConnectorsPrompt(chatOwnerId, chatSlug, activeState);
      if (availableConnectorsPrompt) {
        activeConnectorsPrompt = [activeConnectorsPrompt, availableConnectorsPrompt].filter(Boolean).join('\n\n');
      }
    }
    if (activeConnectorsPrompt) {
      currentSystemPrompt = `${currentSystemPrompt}\n\n${activeConnectorsPrompt}`;
    }
    if (
      activeState.client &&
      activeState.opencodeSession?.id &&
      activeState.lastActiveConnectorsPrompt !== activeConnectorsPrompt &&
      activeConnectorsPrompt
    ) {
      await activeState.client.session.prompt({
        path: { id: activeState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: activeConnectorsPrompt }] },
      });
      activeState.lastActiveConnectorsPrompt = activeConnectorsPrompt;
      log.debug(`Active-connectors prompt injected for session ${sessionId}`);
    }

    const existingSession = await getSession(sessionId);
    const conversationReplay = existingSession && existingSession.messages.length > 2
      ? buildConversationReplay(existingSession.messages.slice(0, -2))
      : undefined;
    const agentDef = getAgentDefinition(agent);
    const tokenBreakdown = createBreakdown({
      systemPrompt: currentSystemPrompt,
      conversationReplay,
      userParts: parts,
      agentPrompt: agentDef?.config?.prompt,
    });
    tokenBreakdown.connectedMcpCount = activeState.connectedMcpIds.size;

    if (activeState.client) {
      try {
        const toolsRes: any = await activeState.client.tool.list({
          query: { provider, model },
        });
        const tools = toolsRes?.data || toolsRes || [];
        if (Array.isArray(tools) && tools.length > 0) {
          const { details, total } = countToolTokens(tools);
          tokenBreakdown.toolDetails = details;
          tokenBreakdown.totalToolTokens = total;
        }
      } catch {
        // tool.list may not be available on all OpenCode versions — fall back to estimates
      }
    }

    activeState.lastTokenBreakdown = tokenBreakdown;

    // Non-tool local models can't drive opencode's native tool loop. Route them
    // to the fenced shell loop instead: it talks to Ollama directly, parses
    // ```bash blocks from the model's text, runs them in the sandbox, and feeds
    // output back — giving small local models real "do things" capability.
    if (leanLocalChat && localEndpoint) {
      runFencedAgentLoop({
        sessionState: activeState,
        baseUrl: localEndpoint.baseUrl,
        model,
        numCtx: Math.min(localModelInfo?.contextLength ?? 16384, 16384),
        systemPrompt: generateLocalSystemPrompt(),
        conversationReplay,
        userText: typeof message === 'string' ? message : '',
        sessionId,
        assistantMessageId,
      }).catch((err) => log.error('Fenced loop crashed:', err));
      return { status: 'processing', sessionId };
    }

    // Arm the no-progress watchdog *before* firing the prompt — if opencode
    // is silently retrying an exhausted/invalid key (no info.error ever
    // surfaces), the first session event won't arrive and the watchdog will
    // unblock the spinner with a synthetic stuck-provider error.
    armNoProgressWatchdog(activeState);

    // Don't await - let it run in background, events will stream
    activeState.client!.session
      .prompt({
        path: { id: activeState.opencodeSession.id },
        body: {
          parts,
          model: {
            providerID: provider,
            modelID: model,
          },
          agent: agent,
          ...(variant && { variant }),
          // Lean local turns: replace opencode's agent prompt with the compact
          // one (byte-stable → server prefix-cache hits), and strip tool
          // schemas entirely since this model can't call tools.
          ...(leanLocalChat && { system: generateLocalSystemPrompt(), tools: { '*': false } }),
          // Tool-capable local models get the curated core set unless the user
          // attached MCPs for this turn.
          ...(localEndpoint && !leanLocalChat && mcpIds.length === 0 && { tools: LOCAL_TOOL_DENYLIST }),
        },
      })
      .then((response: any) => {
        log.debug('Prompt response received');

        // Extract final text for DB persistence only.
        // Do NOT send SSE events here — the event listener already streamed
        // all parts in real-time. Sending again with the DB assistantMessageId
        // (different from the SDK messageId) causes a messageId transition in
        // the frontend, which doubles the accumulated text and duplicates
        // inline {ui_card:} markers (leading to duplicate interactive UI cards).
        if (response?.parts) {
          let finalText = '';
          for (const part of response.parts) {
            if (part.type === 'text') {
              finalText += part.text;
            }
          }

          // Strip duplicate `{ui_card:X}` markers (keep first occurrence of
          // each id, drop the rest). Same dedup applied in messageHandlers.ts
          // for streamed text — this is the fallback persistence path that
          // also needs to be clean so resumed sessions don't replay duplicates.
          if (finalText.includes('{ui_card:')) {
            const seen = new Set<string>();
            finalText = finalText.replace(/\{ui_card:([^}]+)\}/g, (full, id) => {
              if (seen.has(id)) return '';
              seen.add(id);
              return full;
            });
          }

          // Store final assistant message (fallback only)
          updateAssistantMessage(sessionId, assistantMessageId, finalText);
        }
      })
      .catch((err: Error) => {
        // fetch failed = TCP-level drop to OpenCode — it may still be running via the event listener.
        // Don't surface as a user-facing error. Start a watchdog: if OpenCode goes silent and never
        // sends session.idle within 90s, force-idle the session so the frontend unblocks.
        if (err instanceof TypeError && err.message === 'fetch failed') {
          log.warn('Prompt connection lost (fetch failed) - starting watchdog');
          const currentState = smGetSession(sessionId);
          if (currentState) {
            if (currentState.fetchFailedWatchdog) clearTimeout(currentState.fetchFailedWatchdog);
            currentState.fetchFailedWatchdog = setTimeout(async () => {
              currentState.fetchFailedWatchdog = null;
              if (currentState.pendingMessageIds.size === 0) return; // Already went idle naturally
              log.warn(`[WATCHDOG] Session ${sessionId} unresponsive - forcing session idle`);
              await handleSessionIdle(currentState).catch(e => log.error('Watchdog idle error:', e));
              // Tell the frontend the connection was lost so they know to retry
              sendSSE('error', { sessionId, code: NETWORK.INTERRUPTED });
            }, FETCH_FAILED_WATCHDOG_MS);
          }
          return;
        }
        const promptMsg = errMsg(err);
        log.error(`Prompt error: ${promptMsg}`);
        releaseBrowserControl('desktop', sessionId);
        sendSSE('error', { sessionId, message: promptMsg });
      });

    return { status: 'processing', sessionId };
  } catch (error: unknown) {
    const msg = errMsg(error);
    log.error(`Error: ${msg}`);
    return reply.code(500).send({ error: msg });
  }
};
