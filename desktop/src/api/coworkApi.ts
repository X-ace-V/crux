// api/coworkApi.ts

import type {
  InitRequest,
  InitResponse,
  ChatRequest,
  ChatSimpleRequest,
  ChatResponse,
} from '../types/cowork';

const COWORK_API_URL = 'http://localhost:3000/api';

/**
 * Initialize OpenCode server with a folder path
 */
export const initCoworkSession = async (
  folderPath: string,
  provider: string = 'google'
): Promise<InitResponse> => {
  const response = await fetch(`${COWORK_API_URL}/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderPath, provider } as InitRequest),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to initialize' }));
    throw new Error(error.error || 'Failed to initialize Cowork session');
  }

  return response.json();
};

/**
 * Send message to OpenCode agent (when folder is connected)
 */
export const sendAgentMessage = async (
  message: string,
  agent: 'build' | 'plan' = 'build',
  model: string = 'gemini-2.5-flash',
  provider: string = 'google'
): Promise<ChatResponse> => {
  const response = await fetch(`${COWORK_API_URL}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, agent, model, provider } as ChatRequest),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to send message' }));
    throw new Error(error.error || 'Failed to send message');
  }

  return response.json();
};

/**
 * Send message to simple chat (when no folder connected)
 */
export const sendSimpleMessage = async (
  message: string,
  sessionId: string = 'default'
): Promise<ChatResponse> => {
  const response = await fetch(`${COWORK_API_URL}/chat-simple`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, sessionId } as ChatSimpleRequest),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to send message' }));
    throw new Error(error.error || 'Failed to send message');
  }

  return response.json();
};