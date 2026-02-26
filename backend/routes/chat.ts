// routes/chat.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import {
  getSession,
  createSession,
  addMessage,
  updateAssistantMessage,
  updateSession,
} from '../services/database.js';
import { generateTitle } from '../services/titleGenerator.js';
import { getImageAsBase64 } from './upload.js';
import { hasProviderKey, getProviderKey } from '../services/apiKeys.js';
import { authenticate } from '../services/opencode.js';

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
}

// Build parts array for OpenCode prompt
async function buildPromptParts(
  message: string,
  images?: ChatImage[]
): Promise<Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }>> {
  const parts: Array<{ type: 'text'; text: string } | { type: 'file'; url: string; mime: string; name?: string }> = [];

  const hasImages = images && images.length > 0;

  // Add images first (if any)
  if (hasImages) {
    for (const img of images) {
      const imageData = await getImageAsBase64(img.id);
      
      if (imageData) {
        // OpenCode SDK format for images - uses 'file' type with data URL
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

  // Add text message with context about inline images
  // This tells the model NOT to use analyze_image tool for attached images
  if (hasImages) {
    const imageCount = images!.length;
    const imageText = imageCount === 1 
      ? "I've attached an image above that you can see directly in this message."
      : `I've attached ${imageCount} images above that you can see directly in this message.`;
    
    parts.push({ 
      type: 'text', 
      text: `${imageText} Please analyze the image(s) directly - do NOT use the analyze_image tool since the image is already visible to you.\n\nUser message: ${message}` 
    });
  } else {
    parts.push({ type: 'text', text: message });
  }

  return parts;
}

export const chatRoute = async (req: FastifyRequest<{ Body: ChatBody }>, reply: FastifyReply) => {
  const {
    message,
    images,
    sessionId,
    agent = 'build',
    model = 'gemini-2.5-flash',
    provider = 'google',
  } = req.body;

  if (!state.client || !state.session?.id) {
    return reply.code(503).send({ error: 'OpenCode server is starting up. Please try again in a moment.' });
  }

  if (!sessionId) {
    return reply.code(400).send({ error: 'Session ID is required' });
  }

  if (!message || message.trim() === '') {
    return reply.code(400).send({ error: 'Message is required' });
  }

  if (!hasProviderKey(provider)) {
    return reply.code(400).send({
      error: `No API key configured for "${provider}". Add one in Settings > Models.`,
    });
  }

  // Ensure provider is authenticated before sending prompt
  // (handles case where key was saved after server/session startup)
  const providerKey = getProviderKey(provider);
  if (providerKey && state.client) {
    try {
      await authenticate(provider, providerKey);
    } catch (err) {
      console.error(`[CHAT] Failed to authenticate ${provider}:`, err);
    }
  }

  try {
    // Get our session and check if first message
    let session = await getSession(sessionId);
    const isFirstMessage = !session || session.messages.length === 0;

    // Create session if it doesn't exist (sandbox mode)
    if (!session) {
      const mode = state.isSandboxMode ? 'sandbox' : 'opencode';
      session = await createSession(sessionId, mode, state.currentFolderPath);
      console.log(`[CHAT] Created new ${mode} session: ${sessionId}`);

      // Store OpenCode session ID and projectID for resumption
      if (state.session) {
        const opencodeProjectId = (state.session as any).projectID || null;
        await updateSession(sessionId, {
          opencodeSessionId: state.session.id,
          opencodeProjectId,
        });
        console.log(`[CHAT] Linked to OpenCode session: ${state.session.id}, projectId: ${opencodeProjectId}`);
      }
    }

    // Update current session ID in state for event handlers
    state.currentSessionId = sessionId;
    // Track current model/provider for usage recording
    state.currentModel = model;
    state.currentProvider = provider;

    // Store user message (with image references)
    const userMessageId = `user-${Date.now()}`;
    await addMessage(sessionId, {
      id: userMessageId,
      role: 'user',
      content: message,
      // Store image IDs for history/display purposes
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

    console.log(`[CHAT] Sending prompt to ${state.session.id} with model: ${provider}/${model}, agent: ${agent}, images: ${images?.length || 0}`);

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
    state.client.session
      .prompt({
        path: { id: state.session.id },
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

        // If events didn't stream it, send the final response
        // Note: This is a fallback - normally events handle this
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