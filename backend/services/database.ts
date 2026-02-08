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
  if (!session) {
    console.error(`[DATABASE] addMessage: Session not found: ${sessionId}`);
    return null;
  }

  const fullMessage: Message = {
    ...message,
    timestamp: new Date().toISOString(),
  };

  // Initialize arrays for assistant messages
  if (message.role === 'assistant') {
    if (!fullMessage.parts) {
      fullMessage.parts = [];
    }
    if (!fullMessage.toolCalls) {
      fullMessage.toolCalls = [];
    }
    if (!fullMessage.fileDiffs) {
      fullMessage.fileDiffs = [];
    }
  }

  session.messages.push(fullMessage);
  session.updatedAt = new Date().toISOString();
  await db.write();

  console.log(`[DATABASE] Added ${message.role} message: ${message.id}, session: ${sessionId}`);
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
  finalText: string,
  toolCalls?: ToolCall[],
  finalReasoning?: string,
  fileDiffs?: FileDiff[],
  parts?: StoredMessagePart[]
): Promise<Message | null> => {
  console.log(`[DATABASE] updateAssistantMessage:`, {
    sessionId,
    messageId,
    finalTextLength: finalText?.length || 0,
    toolCallsCount: toolCalls?.length || 0,
    fileDiffsCount: fileDiffs?.length || 0,
    partsCount: parts?.length || 0,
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
  
  if (finalReasoning) {
    message.finalReasoning = finalReasoning;
  }
  if (toolCalls && toolCalls.length > 0) {
    message.toolCalls = toolCalls;
  }
  if (fileDiffs && fileDiffs.length > 0) {
    message.fileDiffs = fileDiffs;
    console.log(`[DATABASE] Saved ${fileDiffs.length} file diffs`);
  }
  if (parts && parts.length > 0) {
    message.parts = parts;
  }
  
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
    console.error(`[DATABASE] appendMessagePart: Message not found: ${messageId} in session: ${sessionId}`);
    
    // Log available messages for debugging
    console.error(`[DATABASE] Available messages:`, session.messages.map(m => ({ id: m.id, role: m.role })));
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
    console.log(`[DATABASE] Updated part: ${part.type} (${part.id}) at index ${existingIndex}`);
  } else {
    message.parts.push(part);
    console.log(`[DATABASE] Appended new part: ${part.type} (${part.id}), total parts: ${message.parts.length}`);
  }

  // Log additional details for file_diff parts
  if (part.type === 'file_diff') {
    console.log(`[DATABASE] File diff details:`, {
      path: part.path,
      operation: part.operation,
      summary: part.summary,
      hunksCount: part.hunks?.length || 0,
      hasRaw: !!part.raw,
    });
  }

  // Don't update session.updatedAt for every part (too noisy)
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

// Update the last empty assistant message in a session (for OpenCode streaming)
export const updateLastEmptyAssistantMessage = async (
  sessionId: string,
  finalText: string,
  finalReasoning?: string,
  toolCalls?: ToolCall[],
  fileDiffs?: FileDiff[],
  parts?: StoredMessagePart[]
): Promise<Message | null> => {
  // ENHANCED LOGGING: Log what we received
  console.log(`[DATABASE] updateLastEmptyAssistantMessage called:`, {
    sessionId,
    finalTextLength: finalText?.length || 0,
    finalReasoningLength: finalReasoning?.length || 0,
    toolCallsCount: toolCalls?.length || 0,
    fileDiffsCount: fileDiffs?.length || 0,
    partsCount: parts?.length || 0,
  });

  // Log fileDiffs details if present
  if (fileDiffs && fileDiffs.length > 0) {
    console.log(`[DATABASE] FileDiffs received:`, fileDiffs.map(d => ({
      id: d.id,
      path: d.path,
      operation: d.operation,
      summary: d.summary,
      hunksCount: d.hunks?.length || 0,
      hasRaw: !!d.raw,
    })));
  }

  // Log parts breakdown if present
  if (parts && parts.length > 0) {
    const partsByType = parts.reduce((acc, p) => {
      acc[p.type] = (acc[p.type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    console.log(`[DATABASE] Parts by type:`, partsByType);
  }

  await db.read();

  const session = db.data!.sessions.find((s) => s.id === sessionId);
  if (!session) {
    console.error(`[DATABASE] Session not found: ${sessionId}`);
    return null;
  }

  console.log(`[DATABASE] Session found, total messages: ${session.messages.length}`);

  // Find the last assistant message with empty finalText
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const msg = session.messages[i];
    
    const isEmptyAssistant = msg.role === 'assistant' && 
      (!msg.finalText || msg.finalText === '') && 
      (!msg.content || msg.content === '');

    if (isEmptyAssistant) {
      console.log(`[DATABASE] Found empty assistant message at index ${i}: ${msg.id}`);

  
      // Update all fields
  
      msg.finalText = finalText;
      
      // Remove legacy content field if present (migration)
      if ('content' in msg) {
        delete (msg as any).content;
      }

      if (finalReasoning) {
        msg.finalReasoning = finalReasoning;
      }

  
      // Always set arrays, even if updating existing
      if (toolCalls && toolCalls.length > 0) {
        msg.toolCalls = toolCalls;
        console.log(`[DATABASE] Set toolCalls: ${toolCalls.length} items`);
      }

      if (fileDiffs && fileDiffs.length > 0) {
        msg.fileDiffs = fileDiffs;
        console.log(`[DATABASE] Set fileDiffs: ${fileDiffs.length} items`);
        
        // Extra verification
        fileDiffs.forEach((diff, idx) => {
          console.log(`[DATABASE]   [${idx}] ${diff.path}: +${diff.summary?.added || 0}/-${diff.summary?.removed || 0}, hunks: ${diff.hunks?.length || 0}`);
        });
      } else {
        console.log(`[DATABASE] No fileDiffs to save (received: ${fileDiffs?.length || 0})`);
      }

      if (parts && parts.length > 0) {
        msg.parts = parts;
        console.log(`[DATABASE] Set parts: ${parts.length} items`);
      }

      session.updatedAt = new Date().toISOString();
      
  
      // Write to database
  
      await db.write();

  
      // Verification: Read back and confirm
  
      console.log(`[DATABASE] Message saved. Verifying...`);
      console.log(`[DATABASE] Saved message summary:`, {
        id: msg.id,
        finalTextLength: msg.finalText?.length || 0,
        finalReasoningLength: msg.finalReasoning?.length || 0,
        toolCallsCount: msg.toolCalls?.length || 0,
        fileDiffsCount: msg.fileDiffs?.length || 0,
        partsCount: msg.parts?.length || 0,
      });

      return msg;
    }
  }

  // No empty message found - log all messages for debugging
  console.warn(`[DATABASE] No empty assistant message found in session: ${sessionId}`);
  console.warn(`[DATABASE] Messages in session:`, session.messages.map((m, i) => ({
    index: i,
    id: m.id,
    role: m.role,
    hasContent: !!(m.content || m.finalText),
    contentPreview: (m.content || m.finalText || '').substring(0, 50),
  })));

  return null;
};