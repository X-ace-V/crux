// services/database.ts
import { Low } from 'lowdb';
import { JSONFile } from 'lowdb/node';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Types
export interface ToolCall {
  id: string;
  tool: string;
  status: string;
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  parsedData?: Record<string, any>;
  timestamp: number;
}

export interface FileDiff {
  id: string;
  path: string;
  operation: 'created' | 'modified' | 'deleted';
  summary: { added: number; removed: number };
  hunks: any[];
  raw?: string;
  timestamp: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  timestamp: string;
  content?: string;           
  images?: string[];          
  finalText?: string;         
  finalReasoning?: string;
  parts?: StoredMessagePart[];
  toolCalls?: ToolCall[];
  fileDiffs?: FileDiff[];
}

export interface ChatSession {
  id: string;
  title: string | null;
  mode: 'simple' | 'opencode';
  folderPath: string | null;
  opencodeSessionId: string | null;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

interface DatabaseSchema {
  sessions: ChatSession[];
}

export interface StoredReasoningPart {
  id: string;
  type: 'reasoning';
  text: string;
  timestamp: number;
  order: number;
}

export interface StoredTextPart {
  id: string;
  type: 'text';
  text: string;
  timestamp: number;
  order: number;
}

export interface StoredToolCallPart {
  id: string;
  type: 'tool';
  tool: string;
  status: string;
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  parsedData?: Record<string, any>;
  timestamp: number;
  order: number;
}

export interface StoredFileDiffPart {
  id: string;
  type: 'file_diff';
  path: string;
  operation: 'created' | 'modified' | 'deleted';
  summary: { added: number; removed: number };
  hunks: any[];
  raw?: string;
  timestamp: number;
  order: number;
}

export type StoredMessagePart = | StoredReasoningPart | StoredTextPart | StoredToolCallPart | StoredFileDiffPart;

// Database instance
const dbPath = path.join(__dirname, '..', 'data', 'db.json');
const adapter = new JSONFile<DatabaseSchema>(dbPath);
const defaultData: DatabaseSchema = { sessions: [] };
const db = new Low<DatabaseSchema>(adapter, defaultData);

// Initialize database
export const initDatabase = async (): Promise<void> => {
  await db.read();
  db.data ||= defaultData;
  await db.write();
  console.log('[DATABASE] Initialized at', dbPath);
};

/**
 * Derive toolCalls and fileDiffs from the parts array.
 * This avoids storing duplicate data — parts[] is the single source of truth.
 * Called at read time so API responses include these fields for the frontend.
 */
const enrichMessageFromParts = (message: Message): Message => {
  if (!message.parts || message.parts.length === 0) return message;

  message.toolCalls = message.parts
    .filter((p): p is StoredToolCallPart => p.type === 'tool')
    .map((p) => ({
      id: p.id,
      tool: p.tool,
      status: p.status,
      displayType: p.displayType,
      title: p.title,
      input: p.input,
      output: p.output,
      parsedData: p.parsedData,
      timestamp: p.timestamp,
    }));

  message.fileDiffs = message.parts
    .filter((p): p is StoredFileDiffPart => p.type === 'file_diff')
    .map((p) => ({
      id: p.id,
      path: p.path,
      operation: p.operation,
      summary: p.summary,
      hunks: p.hunks,
      raw: p.raw,
      timestamp: p.timestamp,
    }));

  return message;
};

const enrichSessionMessages = (session: ChatSession): ChatSession => {
  session.messages = session.messages.map(enrichMessageFromParts);
  return session;
};

// Session CRUD operations
export const createSession = async (
  id: string,
  mode: 'simple' | 'opencode',
  folderPath: string | null = null
): Promise<ChatSession> => {
  await db.read();

  const session: ChatSession = {
    id,
    title: null,
    mode,
    folderPath,
    opencodeSessionId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: [],
  };

  db.data!.sessions.unshift(session); // Add to beginning
  await db.write();

  console.log(`[DATABASE] Created session: ${id}`);
  return session;
};

export const getSession = async (id: string): Promise<ChatSession | null> => {
  await db.read();
  const session = db.data!.sessions.find((s) => s.id === id) || null;
  return session ? enrichSessionMessages(session) : null;
};

export const getAllSessions = async (): Promise<ChatSession[]> => {
  await db.read();
  return db.data!.sessions;
};

export const updateSession = async (
  id: string,
  updates: Partial<Pick<ChatSession, 'title' | 'opencodeSessionId' | 'folderPath' | 'mode'>>
): Promise<ChatSession | null> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === id);
  if (!session) return null;

  Object.assign(session, updates, { updatedAt: new Date().toISOString() });
  await db.write();

  console.log(`[DATABASE] Updated session: ${id}`);
  return session;
};

export const deleteSession = async (id: string): Promise<boolean> => {
  await db.read();

  const index = db.data!.sessions.findIndex((s) => s.id === id);
  if (index === -1) return false;

  db.data!.sessions.splice(index, 1);
  await db.write();

  console.log(`[DATABASE] Deleted session: ${id}`);
  return true;
};

// Message operations
export const addMessage = async (
  sessionId: string,
  message: Omit<Message, 'timestamp'>
): Promise<Message | null> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) {
    console.error(`[DATABASE] addMessage: Session not found: ${sessionId}`);
    return null;
  }

  const fullMessage: Message = {
    ...message,
    timestamp: new Date().toISOString(),
  };

  // Initialize fields for assistant messages
  // toolCalls and fileDiffs are derived from parts at read time (enrichMessageFromParts)
  if (message.role === 'assistant') {
    fullMessage.parts = fullMessage.parts || [];
    fullMessage.finalText = fullMessage.finalText || '';
    fullMessage.finalReasoning = fullMessage.finalReasoning || '';
  }

  session.messages.push(fullMessage);
  session.updatedAt = new Date().toISOString();
  await db.write();

  console.log(`[DATABASE] Added ${message.role} message: ${message.id}`);
  return fullMessage;
};

export const getMessages = async (sessionId: string): Promise<Message[]> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) return [];
  return session.messages.map(enrichMessageFromParts);
};

// Update assistant message with final text (fallback for simple chat / prompt response)
export const updateAssistantMessage = async (
  sessionId: string,
  messageId: string,
  finalText: string
): Promise<Message | null> => {
  console.log(`[DATABASE] updateAssistantMessage:`, {
    sessionId,
    messageId,
    finalTextLength: finalText?.length || 0,
  });

  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) {
    console.error(`[DATABASE] updateAssistantMessage: Session not found: ${sessionId}`);
    return null;
  }

  const message = session.messages.find((m) => m.id === messageId);
  if (!message) {
    console.error(`[DATABASE] updateAssistantMessage: Message not found: ${messageId}`);
    return null;
  }

  message.finalText = finalText;

  session.updatedAt = new Date().toISOString();
  await db.write();

  console.log(`[DATABASE] Message ${messageId} updated successfully`);
  return message;
};

// Append a single part to an assistant message (for real-time incremental storage)
export const appendMessagePart = async (
  sessionId: string,
  messageId: string,
  part: StoredMessagePart
): Promise<boolean> => {
  // Validate input
  if (!sessionId || !messageId || !part) {
    console.error(`[DATABASE] appendMessagePart invalid input:`, { sessionId, messageId, partId: part?.id });
    return false;
  }

  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) {
    console.error(`[DATABASE] appendMessagePart: Session not found: ${sessionId}`);
    return false;
  }

  const message = session.messages.find((m) => m.id === messageId);
  if (!message) {
    // If message not found by exact ID, this is likely
    // because we received an SDK messageId. Log but don't error.
    // The mapping should have been done before calling this.
    console.warn(`[DATABASE] appendMessagePart: Message not found: ${messageId}`);
    console.warn(`[DATABASE] This may be an unmapped SDK messageId. Available IDs:`, 
      session.messages.map(m => m.id));
    return false;
  }

  // Initialize parts array if needed
  if (!message.parts) {
    message.parts = [];
  }

  // Check if part already exists (update) or is new (append)
  const existingIndex = message.parts.findIndex((p) => p.id === part.id);

  if (existingIndex >= 0) {
    message.parts[existingIndex] = part;
    console.log(`[DATABASE] Updated part: ${part.type} (${part.id})`);
  } else {
    message.parts.push(part);
    console.log(`[DATABASE] Appended new part: ${part.type} (${part.id}), total: ${message.parts.length}`);
  }

  // Sort parts by ID (ULID) to maintain chronological order
  message.parts.sort((a, b) => a.id.localeCompare(b.id));

  await db.write();
  return true;
};

// Update final computed values without touching parts
export const updateMessageFinals = async (
  sessionId: string,
  messageId: string,
  finalText: string,
  finalReasoning?: string
): Promise<boolean> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) return false;

  const message = session.messages.find((m) => m.id === messageId);
  if (!message) return false;

  message.finalText = finalText;
  if (finalReasoning) {
    message.finalReasoning = finalReasoning;
  }

  session.updatedAt = new Date().toISOString();
  await db.write();

  return true;
};

// Get the DB messageId of the last empty assistant message
// This is used to map SDK messageIds to DB messageIds
export const getLastEmptyAssistantMessageId = async (
  sessionId: string
): Promise<string | null> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) {
    console.log(`[DATABASE] getLastEmptyAssistantMessageId: Session not found: ${sessionId}`);
    return null;
  }

  // Find the last assistant message with empty finalText
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const msg = session.messages[i];
    const isEmptyAssistant = msg.role === 'assistant' && 
      (!msg.finalText || msg.finalText === '') && 
      (!msg.content || msg.content === '');

    if (isEmptyAssistant) {
      console.log(`[DATABASE] Found last empty assistant: ${msg.id} at index ${i}`);
      return msg.id;
    }
  }

  console.log(`[DATABASE] No empty assistant message found in session: ${sessionId}`);
  return null;
};

// Get message by ID (for verification)
export const getMessageById = async (
  sessionId: string,
  messageId: string
): Promise<Message | null> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) return null;

  return session.messages.find((m) => m.id === messageId) || null;
};

// Update the last empty assistant message in a session (for OpenCode streaming)
// Sets finalText/finalReasoning and merges any parts that weren't saved incrementally
export const updateLastEmptyAssistantMessage = async (
  sessionId: string,
  finalText: string,
  finalReasoning?: string,
  parts?: StoredMessagePart[]
): Promise<Message | null> => {
  console.log(`[DATABASE] updateLastEmptyAssistantMessage called:`, {
    sessionId,
    finalTextLength: finalText?.length || 0,
    finalReasoningLength: finalReasoning?.length || 0,
    partsCount: parts?.length || 0,
  });

  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) {
    console.error(`[DATABASE] Session not found: ${sessionId}`);
    return null;
  }

  // Find the last assistant message with empty finalText
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const msg = session.messages[i];

    const isEmptyAssistant = msg.role === 'assistant' &&
      (!msg.finalText || msg.finalText === '') &&
      (!msg.content || msg.content === '');

    if (isEmptyAssistant) {
      console.log(`[DATABASE] Found empty assistant message at index ${i}: ${msg.id}`);

      // Set derived text fields
      msg.finalText = finalText;

      if ('content' in msg) {
        delete (msg as any).content;
      }

      if (finalReasoning) {
        msg.finalReasoning = finalReasoning;
      }

      // Safety net: merge any parts that weren't saved incrementally
      // (e.g., if SDK->DB mapping wasn't available during streaming)
      if (!msg.parts) msg.parts = [];

      if (parts && parts.length > 0) {
        for (const part of parts) {
          const existingIndex = msg.parts.findIndex(p => p.id === part.id);
          if (existingIndex >= 0) {
            msg.parts[existingIndex] = part;
          } else {
            msg.parts.push(part);
          }
        }
        console.log(`[DATABASE] Merged parts: ${msg.parts.length} total`);
      }

      // Sort parts by ID (ULID) - chronological order
      msg.parts.sort((a, b) => a.id.localeCompare(b.id));

      session.updatedAt = new Date().toISOString();
      await db.write();

      console.log(`[DATABASE] Message saved:`, {
        id: msg.id,
        finalTextLength: msg.finalText?.length || 0,
        partsCount: msg.parts?.length || 0,
      });

      return msg;
    }
  }

  console.warn(`[DATABASE] No empty assistant message found in session: ${sessionId}`);
  return null;
};

/**
 * Get recent messages from a session and format them as injectable conversation history.
 * Used when resuming a previous session to give the agent context about past conversation.
 *
 * @param sessionId - The session to read messages from
 * @param limit - Max number of messages to include (default 20)
 * @returns Formatted conversation history string, or empty string if no messages
 */
export const getRecentMessagesForContext = async (
  sessionId: string,
  limit: number = 20
): Promise<string> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session || session.messages.length === 0) {
    return '';
  }

  // Take the last N messages
  const recentMessages = session.messages.slice(-limit);

  const formatted = recentMessages
    .map((msg) => {
      if (msg.role === 'user') {
        return `User: ${msg.content || ''}`;
      } else {
        // For assistant messages, use finalText (the actual response)
        // Skip empty placeholders that never got filled
        const text = msg.finalText || '';
        if (!text.trim()) return null;
        return `Assistant: ${text}`;
      }
    })
    .filter(Boolean)
    .join('\n\n');

  if (!formatted) return '';

  return `## Previous Conversation History (Resuming Session)\n\nThe user is resuming a previous conversation. Here is the recent chat history so you have full context about what was discussed. Continue naturally from where the conversation left off.\n\n${formatted}`;
};