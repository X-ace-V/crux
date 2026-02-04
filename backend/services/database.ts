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
  content: string;
  timestamp: string;
  images?: string[];        // Array of upload IDs for user messages
  toolCalls?: ToolCall[];
  reasoning?: string;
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
  return db.data!.sessions.find((s) => s.id === id) || null;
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
  if (!session) return null;

  const fullMessage: Message = {
    ...message,
    timestamp: new Date().toISOString(),
  };

  session.messages.push(fullMessage);
  session.updatedAt = new Date().toISOString();
  await db.write();

  return fullMessage;
};

export const getMessages = async (sessionId: string): Promise<Message[]> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  return session?.messages || [];
};

// Update assistant message (for streaming completion)
export const updateAssistantMessage = async (
  sessionId: string,
  messageId: string,
  content: string,
  toolCalls?: ToolCall[]
): Promise<Message | null> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) return null;

  const message = session.messages.find((m) => m.id === messageId);
  if (!message) return null;

  message.content = content;
  if (toolCalls) {
    message.toolCalls = toolCalls;
  }
  session.updatedAt = new Date().toISOString();
  await db.write();

  return message;
};

// Update the last empty assistant message in a session (for OpenCode streaming)
export const updateLastEmptyAssistantMessage = async (
  sessionId: string,
  content: string,
  toolCalls?: ToolCall[],
  reasoning?: string,
  fileDiffs?: FileDiff[]
): Promise<Message | null> => {
  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) return null;

  // Find the last assistant message with empty content
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const msg = session.messages[i];
    if (msg.role === 'assistant' && msg.content === '') {
      msg.content = content;
      if (toolCalls && toolCalls.length > 0) {
        msg.toolCalls = toolCalls;
      }
      if (reasoning) {
        msg.reasoning = reasoning;
      }
      if (fileDiffs && fileDiffs.length > 0) {
        msg.fileDiffs = fileDiffs;
      }
      session.updatedAt = new Date().toISOString();
      await db.write();
      
      console.log(`[DATABASE] Updated assistant message - text: ${content.length} chars, tools: ${toolCalls?.length || 0}, diffs: ${fileDiffs?.length || 0}`);
      return msg;
    }
  }

  console.log(`[DATABASE] No empty assistant message found in session: ${sessionId}`);
  return null;
};