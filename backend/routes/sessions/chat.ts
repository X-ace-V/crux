// routes/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../../state.js';
import { sendSSE } from '../../services/sse.js';
import {
  getSession,
  createSession,
  addMessage,
  addMessages,
  updateAssistantMessage,
  updateSession,
  initDatabase,
} from '../../services/storage/database.js';
import { ensureUserDataDir } from '../../services/storage/storage.js';
import { generateTitle } from '../../services/ai/titleGenerator.js';
import { analyzeMedia, isMediaAnalysisAvailable } from '../../services/ai/mediaAnalysis.js';
import { getImageAsBase64, getUploadedImage } from '../upload.js';
import { hasProviderKey, getProviderKey, getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { authenticate } from '../../services/session/opencode.js';
import {
  getSession as smGetSession,
  reassignSessionId,
  createSession as smCreateSession,
  canCreateNewSession,
} from '../../services/session/sessionManager.js';
import { startEventListener } from '../../listeners/index.js';
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../../services/session/systemPrompt.js';
import { buildConversationReplay } from '../../services/session/contextReplay.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import { getAgentIds, getAgentDefinition } from '../../config/agentRegistry.js';
import { isCustomMCP, getMCPAuthConfig } from '../../services/mcp/mcpAuth.js';
import { createLogger } from '../../utils/logger.js';
import { createBreakdown, countToolTokens } from '../../utils/tokenEstimator.js';
import { buildError } from '../../utils/errors/buildError.js';
import { VALIDATION, AUTH, SESSION } from '../../utils/errors/codes.js';
import type { SessionState } from '../../state.js';
import fs from 'fs';
import path from 'path';

const log = createLogger('CHAT');

/**
 * Connect a single MCP on-demand if not already connected for this session.
 * Tracks connected MCPs in sessionState.connectedMcpIds to avoid redundant connects.
 */
async function connectMcpIfNeeded(sessionState: SessionState, mcpId: string): Promise<void> {
  if (!sessionState.client) return;

  if (sessionState.connectedMcpIds.has(mcpId)) {
    log.debug(`MCP ${mcpId} already connected, reusing`);
    return;
  }

  // Register with enabled:true so tools are discoverable after connect.
  // MCPs are NOT pre-registered at startup — they're added on-demand here.
  const userId = sessionState.userId;
  const authConfig = getMCPAuthConfig(mcpId);
  if (authConfig) {
    const isLocal = authConfig.type === 'local';
    const mcpAddConfig: any = {
      enabled: true,
      ...(isLocal
        ? { type: 'local', command: authConfig.command, timeout: 300000 }
        : { type: 'remote', url: authConfig.url }),
    };
    if (authConfig.env && Object.keys(authConfig.env).length > 0) {
      mcpAddConfig.environment = authConfig.env;
    }
    // custom_oauth and opencode_oauth MCPs: inject stored access token as Bearer header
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
  sessionState.activeMcpId = mcpId;
  log.info(`Connected MCP on-demand: ${mcpId}`);

  // Notify the agent that new tools are available
  const opcSessionId = sessionState.opencodeSession?.id;
  if (opcSessionId) {
    try {
      let toolList = '';
      try {
        const result = await sessionState.client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter(t => t.startsWith(`mcp_${mcpId}_`) || t.startsWith(`${mcpId}_`));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable tools:\n${mcpTools.map(t => `- ${t}`).join('\n')}`;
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

interface ChatImage {
  id: string;        // Upload ID from /api/upload/image
  name?: string;     // Optional display name
}

interface ChatBody {
  message: string;
  images?: ChatImage[];  // Array of uploaded image references
  agent?: string;
  model?: string;
  provider?: string;
  sessionId: string;
  mcpId?: string;
}

// Build parts array for OpenCode prompt
async function buildPromptParts(
  message: string,
  images?: ChatImage[],
  username?: string,
  activeProvider?: string,
): Promise<Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }>> {
  const parts: Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }> = [];

  // Separate image uploads from non-image file uploads and media (video/audio) uploads
  const imageUploads: ChatImage[] = [];
  const fileUploads: { name: string; sandboxPath: string }[] = [];
  const mediaUploads: { id: string; name: string; path: string; mimeType: string; mediaType: 'video' | 'audio' }[] = [];

  if (images && images.length > 0) {
    for (const img of images) {
      const uploaded = getUploadedImage(img.id);
      if (!uploaded) continue;

      if (uploaded.isVideo || uploaded.isAudio) {
        // Video/audio file — will be analyzed via media analysis service
        mediaUploads.push({
          id: img.id,
          name: uploaded.originalName,
          path: uploaded.path,
          mimeType: uploaded.mimeType,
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

  // Add images first (if any)
  if (hasImages) {
    for (const img of imageUploads) {
      const imageData = await getImageAsBase64(img.id);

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

  // Analyze media files (video/audio) via dedicated analysis service
  const mediaAnalysisResults: string[] = [];
  if (hasMedia) {
    for (const media of mediaUploads) {
      log.info(`Analyzing ${media.mediaType}: ${media.name} (${media.mimeType})`);
      const result = await analyzeMedia(media.path, media.mimeType, media.mediaType, username, undefined, activeProvider);

      if (result.success) {
        mediaAnalysisResults.push(
          `[${media.mediaType.toUpperCase()} ANALYSIS — "${media.name}" via ${result.provider}/${result.model}]\n${result.analysis}`
        );
        log.info(`${media.mediaType} analysis complete for ${media.name} (${result.analysis.length} chars)`);
      } else {
        mediaAnalysisResults.push(
          `[${media.mediaType.toUpperCase()} ANALYSIS FAILED — "${media.name}"]\n${result.analysis}`
        );
        log.warn(`${media.mediaType} analysis failed for ${media.name}: ${result.analysis}`);
      }
    }
  }

  // Build text message
  let textMessage = message;

  // Add context about inline images
  if (hasImages) {
    const imageCount = imageUploads.length;
    const imageText = imageCount === 1
      ? "I've attached an image above that you can see directly in this message."
      : `I've attached ${imageCount} images above that you can see directly in this message.`;

    // Build file path info for each uploaded image so the agent can access them on disk
    const imagePathLines: string[] = [];
    for (const img of imageUploads) {
      const uploaded = getUploadedImage(img.id);
      if (uploaded) {
        imagePathLines.push(`The uploaded image file is available at: ./${uploaded.originalName}`);
      }
    }
    const imagePathInfo = imagePathLines.length > 0
      ? `\n\n${imagePathLines.join('\n')}\nIf you need to use this file (e.g., embed in a document, copy, convert), use the path above.`
      : '';

    textMessage = `${imageText} Please analyze the image(s) directly - they are already visible to you in this message.${imagePathInfo}\n\nUser message: ${message}`;
  }

  // Add media analysis results as context for the agent
  if (mediaAnalysisResults.length > 0) {
    const mediaContext = mediaAnalysisResults.join('\n\n---\n\n');
    textMessage = `The user uploaded media file(s) that have been analyzed for you. Use the analysis below to help the user.\n\n${mediaContext}\n\nUser message: ${message}`;
  }

  // Add context about non-image files uploaded to sandbox
  if (fileUploads.length > 0) {
    const fileList = fileUploads.map(f => `- ${f.name} (at ${f.sandboxPath})`).join('\n');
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
    log.warn(`404 — sessionId=${sessionId}, found=${!!sessionState}, client=${!!sessionState?.client}, opcSession=${!!sessionState?.opencodeSession}, opcId=${sessionState?.opencodeSession?.id || 'null'}`);
    log.warn(`Active sessions: [${Array.from(globalState.sessions.keys()).join(', ')}]`);
    return reply.code(404).send({ error: 'No active session found' });
  }

  try {
    await sessionState.client.session.abort({
      path: { id: sessionState.opencodeSession.id },
    });
    log.info(`Cancelled generation for session: ${sessionId}`);
    return { success: true };
  } catch (error) {
    log.error('Cancel error:', error);
    return reply.code(500).send({ error: (error as Error).message });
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
    mcpId,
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

  // Validate agent name against registry
  if (!getAgentIds().has(agent)) {
    return reply.code(400).send(buildError(VALIDATION.INVALID_AGENT, `Invalid agent: "${agent}"`));
  }

  // Ensure per-user data dir and SQLite DB are initialized
  if (chatSlug) {
    ensureUserDataDir(chatSlug);
    await initDatabase(chatSlug);
  }

  // --- Resolve which OpenCode server handles this session ---
  let activeState = smGetSession(sessionId);

  if (!activeState) {
    // No running server for this sessionId. Two cases:
    // 1) Unadopted boot server (no DB record) → adopt it
    // 2) All servers are already adopted → spawn a new one

    const fallback = globalState.activeSessionId
      ? smGetSession(globalState.activeSessionId)
      : undefined;

    if (fallback) {
      const fallbackHasDb = await getSession(fallback.sessionId);

      if (!fallbackHasDb) {
        // Case 1: Virgin boot server — adopt it with this session's UUID
        reassignSessionId(fallback.sessionId, sessionId);
        activeState = smGetSession(sessionId)!;
        log.info(`Adopted boot server as session: ${sessionId} (folder: ${activeState.sandboxPath})`);

        // Connect the selected MCP on-demand if specified
        if (mcpId && activeState.client) {
          try {
            await connectMcpIfNeeded(activeState, mcpId);
          } catch (err) {
            log.warn(`Failed to connect MCP ${mcpId}:`, err);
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

        // Inject sandbox system prompt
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

          // Inject conversation history if this is an existing session with prior messages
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

        // Start event listener
        startEventListener(newState);

        // Connect the selected MCP on-demand if specified
        if (mcpId && newState.client) {
          try {
            await connectMcpIfNeeded(newState, mcpId);
          } catch (err) {
            log.warn(`Failed to connect MCP ${mcpId}:`, err);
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

  // Ensure provider is authenticated before sending prompt
  const providerKey = getProviderKey(provider, chatSlug);
  if (providerKey && activeState.client) {
    try {
      await authenticate(activeState, provider, providerKey);
    } catch (err) {
      log.error(`Failed to authenticate ${provider}:`, err);
    }
  }

  try {
    // Get our session and check if first message
    let session = await getSession(sessionId);
    const isFirstMessage = !session || session.messages.length === 0;

    // Create DB session if it doesn't exist
    if (!session) {
      const mode = activeState.isSandboxMode ? 'sandbox' : 'opencode';
      session = await createSession(sessionId, mode, activeState.folderPath, activeState.sandboxPath, activeState.username);
      log.info(`Created new ${mode} DB session: ${sessionId}`);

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

    // Ensure sandbox directory exists if sandbox mode
    if (activeState.isSandboxMode && activeState.sandboxPath) {
      fs.mkdirSync(activeState.sandboxPath, { recursive: true });
    }

    // Copy uploaded files to sandbox if they weren't copied during upload
    // (happens when files are uploaded before session exists, e.g., new chat)
    // Keep the persistent copy in uploads dir so images survive sandbox cleanup.
    if (activeState.isSandboxMode && activeState.sandboxPath && images && images.length > 0) {
      for (const img of images) {
        const uploaded = getUploadedImage(img.id);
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

    // Track current model/provider and re-inject system prompt if model changed
    activeState.userId = (req as any).authUser?.id || activeState.userId;
    const modelChanged = activeState.currentModel !== model || activeState.currentProvider !== provider;
    activeState.currentModel = model;
    activeState.currentProvider = provider;

    if (modelChanged && activeState.client && activeState.opencodeSession) {
      const updatedPrompt = activeState.isSandboxMode
        ? generateSandboxSystemPrompt(model, provider)
        : generateSystemPrompt(activeState.folderPath!, model, provider);

      // Fire-and-forget: noReply=true means we don't use the response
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

    // Store user + assistant placeholder in a single DB write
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

    // On-demand MCP connect: only connect the explicitly requested MCP
    if (mcpId && activeState.client) {
      try {
        await connectMcpIfNeeded(activeState, mcpId);
      } catch (err) {
        log.warn(`Failed to connect MCP ${mcpId}:`, err);
      }
    }

    log.info(`Sending prompt to ${activeState.opencodeSession.id} with model: ${provider}/${model}, agent: ${agent}, images: ${images?.length || 0}`);

    // Generate title async if first message
    if (isFirstMessage) {
      const titleInput = message?.trim()
        ? message
        : `[Uploaded ${images?.length || 1} image(s)]`;
      generateTitle(titleInput, chatSlug, provider).then(async (title) => {
        await updateSession(sessionId, { title });
        sendSSE('session_updated', { sessionId, title });
      });
    }

    // Build prompt parts with images and media analysis
    const parts = await buildPromptParts(message, images, chatSlug, provider);

    // Measure token distribution before sending
    const currentSystemPrompt = activeState.isSandboxMode
      ? generateSandboxSystemPrompt(model, provider)
      : generateSystemPrompt(activeState.folderPath!, model, provider);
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

    // Fetch actual tool definitions from OpenCode and count tokens per tool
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

          // Store final assistant message (fallback only)
          updateAssistantMessage(sessionId, assistantMessageId, finalText);
        }
      })
      .catch((err: Error) => {
        log.error('Prompt error:', err);
        sendSSE('error', { sessionId, message: err.message });
      });

    return { status: 'processing', sessionId };
  } catch (error) {
    log.error('Error:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
