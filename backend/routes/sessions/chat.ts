// routes/sessions/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../../state.js';
import { sendSSE } from '../../services/sse.js';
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
import { hasProviderKey, getProviderKey, getAllProviderKeys } from '../../services/storage/apiKeys.js';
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
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../../services/session/systemPrompt.js';
import { buildConversationReplay } from '../../services/session/contextReplay.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import { getAgentIds, getAgentDefinition } from '../../config/agentRegistry.js';
import { getMCPAuthConfig } from '../../services/mcp/mcpAuth.js';
import {
  CHROME_BROWSER_MCP_ID,
  buildChromeBrowserConnectedPrompt,
  connectChromeBrowserMcpForSession,
  isChromeBrowserMcp,
} from '../../services/mcp/chromeBrowserMcp.js';
import {
  releaseBrowserControl,
} from '../../services/mcp/browserControlLock.js';
import {
  disableBrowserSkillsForSession,
  enableBrowserSkillsForSession,
} from '../../services/mcp/browserSkillGate.js';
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

// If fetch to OpenCode fails, give it this long to recover before force-idling the session
const FETCH_FAILED_WATCHDOG_MS = 90_000;

// ── Timing ──
const LOCAL_MCP_TIMEOUT_MS = 300_000;

// Drop MCPs the user previously selected but didn't pick for *this* turn.
// `client.mcp.disconnect` only closes the transport — the SDK keeps the tool
// schemas in its tool list, so the LLM still sees them and can call them
// (which silently re-opens the transport). To actually take an MCP out of
// the LLM's view we re-`add` it with `enabled: false`. Called every chat
// turn so the SDK state always matches the user's current selection.
async function reconcileActiveMcps(sessionState: SessionState, requestedMcpIds: string[]): Promise<void> {
  if (!sessionState.client) return;
  const requested = new Set(requestedMcpIds);

  for (const id of Array.from(sessionState.connectedMcpIds)) {
    if (requested.has(id)) continue;

    const authConfig = getMCPAuthConfig(id);
    if (!authConfig) continue;

    try {
      // Close the transport first; failures here are usually "already closed".
      await sessionState.client.mcp.disconnect({ path: { name: id } }).catch(() => {});

      // Re-register with enabled:false so the SDK drops the tool schemas.
      // We need a complete config (type + url/command) — `enabled:false` alone isn't enough.
      const isLocal = authConfig.type === 'local';
      const disabledConfig: any = {
        enabled: false,
        ...(isLocal
          ? { type: 'local', command: authConfig.command || [] }
          : { type: 'remote', url: authConfig.url || 'about:blank', oauth: false }),
      };
      await sessionState.client.mcp.add({
        body: { name: id, config: disabledConfig },
      });

      if (isChromeBrowserMcp(id)) {
        disableBrowserSkillsForSession(sessionState.spawnSessionId);
        releaseBrowserControl('desktop', sessionState.sessionId);
      }

      sessionState.connectedMcpIds.delete(id);
      sessionState.activeMcpIds.delete(id);
      log.info(`Reconcile: disabled ${id} for this turn (not in mcpIds)`);
    } catch (err) {
      log.warn(`Reconcile: failed to disable ${id}: ${(err as Error)?.message}`);
    }
  }
}

async function connectMcpIfNeeded(sessionState: SessionState, mcpId: string): Promise<void> {
  if (!sessionState.client) return;

  if (sessionState.connectedMcpIds.has(mcpId)) {
    log.debug(`MCP ${mcpId} already connected, reusing`);
    if (isChromeBrowserMcp(mcpId)) {
      enableBrowserSkillsForSession(sessionState.spawnSessionId);
    }
    return;
  }

  if (isChromeBrowserMcp(mcpId)) {
    const chromeTools = await connectChromeBrowserMcpForSession(sessionState, 'desktop');
    enableBrowserSkillsForSession(sessionState.spawnSessionId);

    const opcSessionId = sessionState.opencodeSession?.id;
    if (opcSessionId) {
      await sessionState.client.session.prompt({
        path: { id: opcSessionId },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: buildChromeBrowserConnectedPrompt(chromeTools) }],
        },
      }).catch((err) => {
        log.warn(`Failed to notify agent of Chrome connect:`, (err as Error)?.message);
      });
    }
    return;
  }

  // MCPs aren't pre-registered at startup — added on-demand here, before connect()
  const userId = sessionState.userId;
  const authConfig = getMCPAuthConfig(mcpId);
  if (authConfig) {
    const isLocal = authConfig.type === 'local';
    const mcpAddConfig: any = {
      enabled: true,
      ...(isLocal
        ? { type: 'local', command: authConfig.command, timeout: LOCAL_MCP_TIMEOUT_MS }
        : { type: 'remote', url: authConfig.url }),
    };
    if (authConfig.env && Object.keys(authConfig.env).length > 0) {
      mcpAddConfig.environment = authConfig.env;
    }
    // SDK OAuth is CLI-only — inject our stored Bearer token instead
    if ((authConfig.authType === 'custom_oauth' || authConfig.authType === 'opencode_oauth') && !isLocal && userId) {
      mcpAddConfig.oauth = false;
      const { getConnectorAuthData } = await import('../../services/mcp/connectors.js');
      const authData = await getConnectorAuthData(userId, mcpId);
      const accessToken = authData?.credentials?.accessToken as string | undefined;
      if (accessToken) {
        mcpAddConfig.headers = { Authorization: `Bearer ${accessToken}` };
      }
    } else {
      mcpAddConfig.oauth = false;
    }
    await sessionState.client.mcp.add({
      body: { name: mcpId, config: mcpAddConfig },
    }).catch(() => {});
  }

  await sessionState.client.mcp.connect({ path: { name: mcpId } });
  sessionState.connectedMcpIds.add(mcpId);
  sessionState.activeMcpIds.add(mcpId);
  log.debug(`Connected MCP on-demand: ${mcpId}`);

  const opcSessionId = sessionState.opencodeSession?.id;
  if (opcSessionId) {
    try {
      let toolList = '';
      try {
        const result = await sessionState.client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter(toolId => toolId.startsWith(`mcp_${mcpId}_`) || toolId.startsWith(`${mcpId}_`));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable tools:\n${mcpTools.map(tool => `- ${tool}`).join('\n')}`;
        }
      } catch { /* tool.ids() is experimental */ }

      const mcpName = authConfig?.name || mcpId;
      await sessionState.client.session.prompt({
        path: { id: opcSessionId },
        body: {
          noReply: true,
          parts: [{ type: 'text', text: `[System] MCP "${mcpName}" has been connected. You now have access to ${mcpName} tools.${toolList}\nUse these tools when the user asks for ${mcpName}-related tasks.` }],
        },
      });
      log.debug(`Agent notified: ${mcpId} connected`);
    } catch (err) {
      log.warn(`Failed to notify agent of MCP connect:`, (err as Error)?.message);
    }
  }
}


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
}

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

  try {
    sessionState.wasCancelled = true;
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

export const chatRoute = async (req: FastifyRequest<{ Body: ChatBody }>, reply: FastifyReply) => {
  const {
    message,
    images,
    sessionId,
    agent = 'build',
    model,
    provider,
    mcpIds = [],
    imageModel,
    variant,
  } = req.body;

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
  if (!hasProviderKey(provider, chatSlug)) {
    return reply.code(400).send(buildError(AUTH.KEY_MISSING, `API key not configured for ${provider}`));
  }

  if (!getAgentIds().has(agent)) {
    return reply.code(400).send(buildError(VALIDATION.INVALID_AGENT, `Invalid agent: "${agent}"`));
  }

  if (chatSlug) {
    ensureUserDataDir(chatSlug);
    ensureMarkdownMemoryFiles(chatSlug);
    // DB context is already bound by the global onRequest hook (server.ts).
  }

  // ── Session Resolution ──
  log.info(`[chat-debug] entry: req sessionId=${sessionId}, slug=${chatSlug}, bootSessionId=${globalState.bootSessionId}`);
  let activeState = smGetSession(sessionId);
  log.info(`[chat-debug] smGetSession(${sessionId}) ${activeState ? 'HIT (sessionState.sessionId=' + activeState.sessionId + ')' : 'MISS'}`);

  if (!activeState) {
    // No running server for this sessionId. Two cases:
    // 1) Unadopted boot server (no DB record) → adopt it
    // 2) All servers are already adopted → spawn a new one

    // claimBootSession atomically grabs and clears the boot pointer so concurrent
    // requests can't race to adopt the same server across await boundaries.
    const bootSession = claimBootSession();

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
          await createSession(sessionId, 'sandbox', null, activeState.sandboxPath, chatSlug || null);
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
        });

        if (newState.client && newState.opencodeSession) {
          const storedKeys = getAllProviderKeys(chatSlug);
          const firstProvider = storedKeys.length > 0 ? storedKeys[0].id : provider;
          const defaultModel = getDefaultModelForProvider(firstProvider) || model;
          const sandboxPrompt = generateSandboxSystemPrompt(defaultModel, firstProvider);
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
      log.info(`[chat-debug] Creating DB session row id=${sessionId} mode=${mode} username=${activeState.username} sandboxPath=${activeState.sandboxPath}`);
      try {
        session = await createSession(sessionId, mode, activeState.folderPath, activeState.sandboxPath, activeState.username);
        log.info(`[chat-debug] DB session row created OK: id=${sessionId}`);
      } catch (err) {
        log.error(`[chat-debug] DB session row INSERT FAILED for id=${sessionId}:`, err);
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
    const modelChanged = activeState.currentModel !== model || activeState.currentProvider !== provider;
    activeState.currentModel = model;
    activeState.currentProvider = provider;
    if (imageModel) {
      activeState.currentImageModel = imageModel;
      // Key the temp file on spawnSessionId — the child reads it via CRUX_SESSION_ID
      // env var which is frozen at spawn time. After boot-server adoption, the live
      // `sessionId` no longer matches the env, so writing to `${sessionId}.txt` would
      // land at a path the child never looks at, silently falling back to 'gemini'.
      const imageModelPath = path.join(os.tmpdir(), `crux-imagemodel-${activeState.spawnSessionId}.txt`);
      fs.writeFileSync(imageModelPath, imageModel, 'utf-8');
    }

    if (modelChanged && activeState.client && activeState.opencodeSession) {
      const updatedPrompt = activeState.isSandboxMode
        ? generateSandboxSystemPrompt(model, provider)
        : generateSystemPrompt(activeState.folderPath!, model, provider);

      activeState.client.session.prompt({
        path: { id: activeState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: updatedPrompt }] },
      }).catch(err => {
        log.error(`System prompt re-injection failed:`, err);
      });
      log.debug(`System prompt re-injected for model change: ${provider}/${model}`);
    }
    updateSession(sessionId, { needsSummary: true }).catch(err => {
      log.error(`Failed to set needsSummary:`, err);
    });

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
      generateTitle(titleInput, chatSlug, provider).then(async (title) => {
        await updateSession(sessionId, { title });
        sendSSE('session_updated', { sessionId, title });
      });
    }

    const parts = await buildPromptParts(message, images, chatSlug);

    let currentSystemPrompt = activeState.isSandboxMode
      ? generateSandboxSystemPrompt(model, provider)
      : generateSystemPrompt(activeState.folderPath!, model, provider);

    const markdownMemoryPrompt = buildMarkdownMemoryPrompt(chatSlug);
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
        },
      })
      .then((response: any) => {
        log.debug('Prompt response:', JSON.stringify(response).substring(0, 200));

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
