// routes/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { globalState } from '../../state.js';
import { sendSSE } from '../../services/sse.js';
import {
  getSession,
  createSession,
  addMessage,
  updateAssistantMessage,
  updateSession,
} from '../../services/storage/database.js';
import { generateTitle } from '../../services/ai/titleGenerator.js';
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
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import { isCustomMCP, getMCPAuthConfig } from '../../services/mcp/mcpAuth.js';
import { getAutoConnectableMCPIds } from '../../services/mcp/mcp.js';
import fs from 'fs';
import path from 'path';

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
  images?: ChatImage[]
): Promise<Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }>> {
  const parts: Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }> = [];

  // Separate image uploads from non-image file uploads
  const imageUploads: ChatImage[] = [];
  const fileUploads: { name: string; sandboxPath: string }[] = [];

  if (images && images.length > 0) {
    for (const img of images) {
      const uploaded = getUploadedImage(img.id);
      if (uploaded && !uploaded.isImage && uploaded.sandboxFilePath) {
        // Non-image file already in sandbox — agent can access it directly
        fileUploads.push({ name: uploaded.originalName, sandboxPath: uploaded.sandboxFilePath });
      } else {
        imageUploads.push(img);
      }
    }
  }

  const hasImages = imageUploads.length > 0;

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

        console.log(`[CHAT] Added image: ${img.id} (${imageData.mimeType})`);
      } else {
        console.warn(`[CHAT] Failed to load image: ${img.id}`);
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
        imagePathLines.push(`The uploaded image file is available at: ${uploaded.path} (original name: ${uploaded.originalName})`);
      }
    }
    const imagePathInfo = imagePathLines.length > 0
      ? `\n\n${imagePathLines.join('\n')}\nIf you need to use this file (e.g., embed in a document, copy, convert), use the absolute path above.`
      : '';

    textMessage = `${imageText} Please analyze the image(s) directly - do NOT use the analyze_image tool since the image is already visible to you.${imagePathInfo}\n\nUser message: ${message}`;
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
    console.warn(`[CANCEL] 404 — sessionId=${sessionId}, found=${!!sessionState}, client=${!!sessionState?.client}, opcSession=${!!sessionState?.opencodeSession}, opcId=${sessionState?.opencodeSession?.id || 'null'}`);
    console.warn(`[CANCEL] Active sessions: [${Array.from(globalState.sessions.keys()).join(', ')}]`);
    return reply.code(404).send({ error: 'No active session found' });
  }

  try {
    await sessionState.client.session.abort({
      path: { id: sessionState.opencodeSession.id },
    });
    console.log(`[CHAT] Cancelled generation for session: ${sessionId}`);
    return { success: true };
  } catch (error) {
    console.error('[CHAT] Cancel error:', error);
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

  if (!message || message.trim() === '') {
    return reply.code(400).send({ error: 'Message is required' });
  }

  if (!provider || !model) {
    return reply.code(400).send({ error: 'provider and model are required' });
  }

  if (!hasProviderKey(provider)) {
    return reply.code(400).send({
      error: `No API key configured for "${provider}". Add one in Settings > Models.`,
    });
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
        console.log(`[CHAT] Adopted boot server as session: ${sessionId} (folder: ${activeState.sandboxPath})`);

        // Auto-connect the selected custom MCP if specified
        if (mcpId && isCustomMCP(mcpId) && activeState.client) {
          try {
            const authConfig = getMCPAuthConfig(mcpId);
            if (authConfig) {
              const mcpAddConfig: any = {
                enabled: false,
                ...(authConfig.type === 'local'
                  ? { type: 'local', command: authConfig.command, timeout: 300000 }
                  : { type: 'remote', url: authConfig.url, oauth: false }),
              };
              if (authConfig.env && Object.keys(authConfig.env).length > 0) {
                mcpAddConfig.environment = authConfig.env;
              }
              await activeState.client.mcp.add({
                body: { name: mcpId, config: mcpAddConfig },
              }).catch(() => { /* may already exist */ });
            }
            await activeState.client.mcp.connect({ path: { name: mcpId } });
            activeState.activeMcpId = mcpId;
            console.log(`[CHAT] Auto-connected selected MCP: ${mcpId}`);
          } catch (err) {
            console.warn(`[CHAT] Failed to auto-connect MCP ${mcpId}:`, err);
          }
        }
      }
    }

    // Case 2: Need a new server
    if (!activeState) {
      if (!canCreateNewSession()) {
        return reply.code(503).send({ error: 'Maximum concurrent sessions reached. Close a session first.' });
      }

      console.log(`[CHAT] Spawning new OpenCode server for session: ${sessionId}`);
      try {
        const newState = await smCreateSession({
          sessionId,
          sandboxMode: true,
          provider,
          model,
        });

        // Inject sandbox system prompt
        if (newState.client && newState.opencodeSession) {
          const storedKeys = getAllProviderKeys();
          const firstProvider = storedKeys.length > 0 ? storedKeys[0].id : provider;
          const defaultModel = getDefaultModelForProvider(firstProvider) || model;
          const sandboxPrompt = generateSandboxSystemPrompt(defaultModel, firstProvider);
          await newState.client.session.prompt({
            path: { id: newState.opencodeSession.id },
            body: { noReply: true, parts: [{ type: 'text', text: sandboxPrompt }] },
          });
          console.log(`[CHAT] System prompt injected for new session: ${sessionId}`);
        }

        // Start event listener
        startEventListener(newState);

        // Auto-connect the selected custom MCP if specified
        if (mcpId && isCustomMCP(mcpId) && newState.client) {
          try {
            const authConfig = getMCPAuthConfig(mcpId);
            if (authConfig) {
              const mcpAddConfig: any = {
                enabled: false,
                ...(authConfig.type === 'local'
                  ? { type: 'local', command: authConfig.command, timeout: 300000 }
                  : { type: 'remote', url: authConfig.url, oauth: false }),
              };
              if (authConfig.env && Object.keys(authConfig.env).length > 0) {
                mcpAddConfig.environment = authConfig.env;
              }
              await newState.client.mcp.add({
                body: { name: mcpId, config: mcpAddConfig },
              }).catch(() => { /* may already exist */ });
            }
            await newState.client.mcp.connect({ path: { name: mcpId } });
            newState.activeMcpId = mcpId;
            console.log(`[CHAT] Auto-connected selected MCP: ${mcpId}`);
          } catch (err) {
            console.warn(`[CHAT] Failed to auto-connect MCP ${mcpId}:`, err);
          }
        }

        activeState = newState;
      } catch (err) {
        console.error(`[CHAT] Failed to spawn server for ${sessionId}:`, err);
        return reply.code(503).send({ error: 'Failed to start OpenCode server. Please try again.' });
      }
    }
  }

  if (!activeState || !activeState.client || !activeState.opencodeSession?.id) {
    return reply.code(503).send({ error: 'OpenCode server is starting up. Please try again in a moment.' });
  }

  // Ensure provider is authenticated before sending prompt
  const providerKey = getProviderKey(provider);
  if (providerKey && activeState.client) {
    try {
      await authenticate(activeState, provider, providerKey);
    } catch (err) {
      console.error(`[CHAT] Failed to authenticate ${provider}:`, err);
    }
  }

  try {
    // Get our session and check if first message
    let session = await getSession(sessionId);
    const isFirstMessage = !session || session.messages.length === 0;

    // Create DB session if it doesn't exist
    if (!session) {
      const mode = activeState.isSandboxMode ? 'sandbox' : 'opencode';
      session = await createSession(sessionId, mode, activeState.folderPath, activeState.sandboxPath);
      console.log(`[CHAT] Created new ${mode} DB session: ${sessionId}`);

      // Store OpenCode session ID and projectID for resumption
      if (activeState.opencodeSession) {
        const opencodeProjectId = (activeState.opencodeSession as any).projectID || null;
        await updateSession(sessionId, {
          opencodeSessionId: activeState.opencodeSession.id,
          opencodeProjectId,
        });
        console.log(`[CHAT] Linked to OpenCode session: ${activeState.opencodeSession.id}, projectId: ${opencodeProjectId}`);
      }
    }

    // Ensure sandbox directory exists if sandbox mode
    if (activeState.isSandboxMode && activeState.sandboxPath) {
      fs.mkdirSync(activeState.sandboxPath, { recursive: true });
    }

    // Copy uploaded files to sandbox if they weren't copied during upload
    // (happens when files are uploaded before session exists, e.g., new chat)
    if (activeState.isSandboxMode && activeState.sandboxPath && images && images.length > 0) {
      for (const img of images) {
        const uploaded = getUploadedImage(img.id);
        if (uploaded && !uploaded.sandboxFilePath) {
          const sandboxFilePath = path.join(activeState.sandboxPath, uploaded.originalName);
          fs.copyFileSync(uploaded.path, sandboxFilePath);
          // Remove the temp file from uploads dir since it now lives in sandbox
          const uploadsPath = uploaded.path;
          uploaded.sandboxFilePath = sandboxFilePath;
          uploaded.path = sandboxFilePath;
          uploaded.isImage = !!uploaded.mimeType.startsWith('image/');
          try { fs.unlinkSync(uploadsPath); } catch (_) { /* ignore if already gone */ }
          console.log(`[CHAT] Deferred sandbox move: ${sandboxFilePath}`);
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

      await activeState.client.session.prompt({
        path: { id: activeState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: updatedPrompt }] },
      });
      console.log(`[CHAT] System prompt re-injected for model change: ${provider}/${model}`);
    }
    updateSession(sessionId, { needsSummary: true }).catch(err => {
      console.error(`[CHAT] Failed to set needsSummary:`, err);
    });

    // Store user message (with image references)
    const userMessageId = `user-${Date.now()}`;
    await addMessage(sessionId, {
      id: userMessageId,
      role: 'user',
      content: message,
      ...(images && images.length > 0 && {
        images: images.map(img => img.id)
      }),
    });

    // Create placeholder for assistant message
    const assistantMessageId = `assistant-${Date.now()}`;
    await addMessage(sessionId, {
      id: assistantMessageId,
      role: 'assistant',
      finalText: '',
      parts: [],
    });

    // Auto-connect all connected MCPs when no explicit MCP is selected
    if (!mcpId && activeState.client) {
      const autoConnectIds = getAutoConnectableMCPIds();
      if (autoConnectIds.length > 0) {
        const results = await Promise.allSettled(
          autoConnectIds.map(async (id) => {
            try {
              await activeState.client!.mcp.connect({ path: { name: id } });
              return id;
            } catch (err) {
              console.warn(`[CHAT] Auto-connect failed for MCP ${id}:`, err);
              throw err;
            }
          })
        );
        const connected = results
          .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
          .map((r) => r.value);
        if (connected.length > 0) {
          console.log(`[CHAT] Auto-connected MCPs: [${connected.join(', ')}]`);
        }
      }
    }

    console.log(`[CHAT] Sending prompt to ${activeState.opencodeSession.id} with model: ${provider}/${model}, agent: ${agent}, images: ${images?.length || 0}`);

    // Generate title async if first message
    if (isFirstMessage) {
      generateTitle(message).then(async (title) => {
        await updateSession(sessionId, { title });
        sendSSE('session_updated', { sessionId, title });
      });
    }

    // Build prompt parts with images
    const parts = await buildPromptParts(message, images);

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
        console.log('[PROMPT RESPONSE]:', JSON.stringify(response).substring(0, 500));

        if (response?.parts) {
          let finalText = '';
          for (const part of response.parts) {
            if (part.type === 'text') {
              finalText += part.text;
              sendSSE('agent_stream', {
                id: part.id || assistantMessageId,
                messageId: assistantMessageId,
                sessionId,
                text: part.text,
                contentType: 'text',
                streamStatus: 'complete',
                thinkingComplete: true,
              });
            }
          }

          // Store final assistant message (fallback only)
          updateAssistantMessage(sessionId, assistantMessageId, finalText);
        }
      })
      .catch((err: Error) => {
        console.error('[PROMPT ERROR]', err);
        sendSSE('error', { sessionId, message: err.message });
      });

    return { status: 'processing', sessionId };
  } catch (error) {
    console.error('[CHAT] Error:', error);
    return reply.code(500).send({ error: (error as Error).message });
  }
};
