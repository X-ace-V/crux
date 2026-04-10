// services/database.ts — SQLite backend (better-sqlite3)
import { AsyncLocalStorage } from 'node:async_hooks';
import Database from 'better-sqlite3';
import { getUserPaths } from '../../config.js';
import { ensureParentDir } from './storage.js';
import { createLogger } from '../../utils/logger.js';
import type {
  ToolCall,
  FileDiff,
  Message,
  ChatSession,
  StoredReasoningPart,
  StoredTextPart,
  StoredToolCallPart,
  StoredFileDiffPart,
  StoredMessagePart,
  TelegramLink,
  DiscordLink,
} from '../../types/storage.js';

export type {
  ToolCall,
  FileDiff,
  Message,
  ChatSession,
  StoredReasoningPart,
  StoredTextPart,
  StoredToolCallPart,
  StoredFileDiffPart,
  StoredMessagePart,
  TelegramLink,
  DiscordLink,
};

const log = createLogger('DATABASE');

// ── Per-User SQLite Connection Pool ──

interface PreparedStatements {
  insertSession: Database.Statement;
  getSession: Database.Statement;
  getAllSessions: Database.Statement;
  updateSessionTitle: Database.Statement;
  deleteSession: Database.Statement;
  insertMessage: Database.Statement;
  upsertPart: Database.Statement;
  getSessionsNeedingSummary: Database.Statement;
}

interface UserDbConnection {
  db: Database.Database;
  stmts: PreparedStatements;
}

const connections = new Map<string, UserDbConnection>();

// Per-request DB context. Each Fastify request (or channel handler) runs inside
// its own AsyncLocalStorage scope, so two concurrent users can never see each
// other's connection — there is no global "active user" to clobber.
const dbContext = new AsyncLocalStorage<string>();

const active = (): UserDbConnection => {
  const username = dbContext.getStore();
  if (!username) throw new Error('No active database — wrap your call in runWithUserDb() or use the Fastify hook');
  const connection = connections.get(username);
  if (!connection) throw new Error(`Database not initialized for: ${username}`);
  return connection;
};

/**
 * Run `fn` inside a DB context bound to `username`. Ensures the connection
 * exists, then enters an AsyncLocalStorage scope so all subsequent `active()`
 * calls inside `fn` (including across awaits) resolve to this user's database.
 *
 * Use this for any code that touches the DB OUTSIDE a Fastify request —
 * channel adapters (Telegram/Discord), background jobs, startup catch-up, etc.
 */
export const runWithUserDb = async <T>(
  username: string,
  fn: () => Promise<T> | T,
): Promise<T> => {
  await initDatabase(username);
  return dbContext.run(username, fn);
};

/**
 * Enter a DB context for the rest of the current async chain WITHOUT a callback.
 *
 * WARNING: `enterWith` only affects the CURRENT async resource. If you call
 * this from inside an `async` function, the store will NOT propagate back to
 * the caller after the function returns. For Fastify hooks, use
 * `runDbContextSync(username, done)` from a callback-style hook instead.
 *
 * Caller MUST have already awaited `initDatabase(username)`.
 */
export const enterUserDbContext = (username: string): void => {
  dbContext.enterWith(username);
};

/**
 * Synchronously enter a DB context and invoke `next`. Designed for Fastify
 * callback-style hooks: passing the hook's `done` callback as `next` causes
 * the rest of the request lifecycle (subsequent hooks + the route handler) to
 * run inside the AsyncLocalStorage scope, because Fastify's continuation chain
 * inherits the async context active when `done` is called.
 *
 * Caller MUST have already awaited `initDatabase(username)`.
 */
export const runDbContextSync = (username: string, next: () => void): void => {
  dbContext.run(username, next);
};

const createTablesOn = (database: Database.Database) => {
  database.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      title TEXT,
      mode TEXT NOT NULL DEFAULT 'sandbox',
      folder_path TEXT,
      sandbox_path TEXT,
      opencode_session_id TEXT,
      opencode_project_id TEXT,
      needs_summary INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      session_id TEXT NOT NULL,
      id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT,
      images TEXT,
      final_text TEXT,
      final_reasoning TEXT,
      timestamp TEXT NOT NULL,
      PRIMARY KEY (session_id, id),
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_parts (
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT NOT NULL,
      part_order INTEGER NOT NULL DEFAULT 0,
      timestamp INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session_id, message_id, id),
      FOREIGN KEY (session_id, message_id) REFERENCES messages(session_id, id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_message_parts_message ON message_parts(session_id, message_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_needs_summary ON sessions(needs_summary) WHERE needs_summary = 1;
  `);

  // Migration: add user_id column if missing (for existing databases)
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN user_id TEXT`);
    log.info('Added user_id column to sessions table');
  } catch {
    // Column already exists — ignore
  }

  // Index on user_id (must come after ALTER in case column was just added)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);`);
};

const prepareStatementsOn = (database: Database.Database): PreparedStatements => ({
  insertSession: database.prepare(`
    INSERT INTO sessions (id, user_id, title, mode, folder_path, sandbox_path, opencode_session_id, opencode_project_id, needs_summary, created_at, updated_at)
    VALUES (@id, @userId, @title, @mode, @folderPath, @sandboxPath, @opencodeSessionId, @opencodeProjectId, @needsSummary, @createdAt, @updatedAt)
  `),
  getSession: database.prepare(`SELECT * FROM sessions WHERE id = ?`),
  getAllSessions: database.prepare(`SELECT * FROM sessions ORDER BY created_at DESC`),
  updateSessionTitle: database.prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`),
  deleteSession: database.prepare(`DELETE FROM sessions WHERE id = ?`),
  insertMessage: database.prepare(`
    INSERT INTO messages (session_id, id, role, content, images, final_text, final_reasoning, timestamp)
    VALUES (@sessionId, @id, @role, @content, @images, @finalText, @finalReasoning, @timestamp)
  `),
  upsertPart: database.prepare(`
    INSERT INTO message_parts (session_id, message_id, id, type, data, part_order, timestamp)
    VALUES (@sessionId, @messageId, @id, @type, @data, @partOrder, @timestamp)
    ON CONFLICT(session_id, message_id, id) DO UPDATE SET
      data = @data, part_order = @partOrder, timestamp = @timestamp
  `),
  getSessionsNeedingSummary: database.prepare(
    `SELECT * FROM sessions WHERE needs_summary = 1`
  ),
});

/**
 * Derive toolCalls and fileDiffs from the parts array.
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

/** Reconstitute a Message from DB rows + parts rows */
const rowToMessage = (
  row: any,
  partRows: any[]
): Message => {
  const msg: Message = {
    id: row.id,
    role: row.role,
    timestamp: row.timestamp,
  };
  if (row.content) msg.content = row.content;
  if (row.images) msg.images = JSON.parse(row.images);
  if (row.final_text !== null && row.final_text !== undefined) msg.finalText = row.final_text;
  if (row.final_reasoning) msg.finalReasoning = row.final_reasoning;

  if (partRows.length > 0) {
    msg.parts = partRows.map(p => JSON.parse(p.data) as StoredMessagePart);
    // Sort parts by ID (ULID) for chronological order
    msg.parts.sort((a, b) => a.id.localeCompare(b.id));
  } else if (row.role === 'assistant') {
    msg.parts = [];
  }

  return enrichMessageFromParts(msg);
};

/** Load all messages for a session */
const loadMessages = (sessionId: string): Message[] => {
  const { db } = active();
  const msgRows = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? ORDER BY rowid ASC`
  ).all(sessionId);

  if (msgRows.length === 0) return [];

  // Batch-load all parts for this session in one query
  const allParts = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? ORDER BY message_id, part_order ASC`
  ).all(sessionId) as any[];

  // Group parts by message_id
  const partsByMsg = new Map<string, any[]>();
  for (const p of allParts) {
    const arr = partsByMsg.get(p.message_id) || [];
    arr.push(p);
    partsByMsg.set(p.message_id, arr);
  }

  return (msgRows as any[]).map(row =>
    rowToMessage(row, partsByMsg.get(row.id) || [])
  );
};

/** Convert a session DB row + messages into ChatSession */
const rowToSession = (row: any, messages: Message[]): ChatSession => ({
  id: row.id,
  userId: row.user_id ?? null,
  title: row.title,
  mode: row.mode,
  folderPath: row.folder_path,
  sandboxPath: row.sandbox_path,
  opencodeSessionId: row.opencode_session_id,
  opencodeProjectId: row.opencode_project_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  messages,
  needsSummary: row.needs_summary === 1,
});

/**
 * Ensure a per-user SQLite connection exists. Idempotent — safe to call on
 * every request. Does NOT change which DB is "active" for the current code
 * path; that's the job of `runWithUserDb()` / `enterUserDbContext()`.
 *
 * @param username — the user's slug (folder name under Crux/)
 */
export const initDatabase = async (username?: string): Promise<void> => {
  if (!username) {
    throw new Error('[DATABASE] initDatabase requires a username (per-user SQLite)');
  }

  // Already initialized for this user — nothing to do
  if (connections.has(username)) return;

  const sqlitePath = getUserPaths(username).sqlitePath;
  ensureParentDir(sqlitePath);
  const newDb = new Database(sqlitePath);

  // Performance: WAL mode + busy timeout for concurrency
  newDb.pragma('journal_mode = WAL');
  newDb.pragma('busy_timeout = 5000');
  newDb.pragma('foreign_keys = ON');

  createTablesOn(newDb);
  const newStmts = prepareStatementsOn(newDb);

  connections.set(username, { db: newDb, stmts: newStmts });

  // Path contains username — keep at debug to avoid leaking PII to prod logs
  log.debug('SQLite initialized at', sqlitePath);
  log.info('SQLite initialized for user');
};

/**
 * Close and remove a user's database connection.
 * Called on logout to ensure the next user gets a fresh connection.
 */
export const closeDatabase = (username: string): void => {
  const connection = connections.get(username);
  if (!connection) return;
  try { connection.db.close(); } catch {}
  connections.delete(username);
  // username is PII — drop from message
  log.debug('Closed user database');
};

export const createSession = async (
  id: string,
  mode: 'sandbox' | 'opencode',
  folderPath: string | null = null,
  sandboxPath: string | null = null,
  userId: string | null = null
): Promise<ChatSession> => {
  const { stmts } = active();
  const now = new Date().toISOString();
  stmts.insertSession.run({
    id,
    userId,
    title: null,
    mode,
    folderPath,
    sandboxPath,
    opencodeSessionId: null,
    opencodeProjectId: null,
    needsSummary: 0,
    createdAt: now,
    updatedAt: now,
  });

  log.debug(`Created session: ${id}`);
  return {
    id, userId, title: null, mode, folderPath, sandboxPath,
    opencodeSessionId: null, opencodeProjectId: null,
    createdAt: now, updatedAt: now, messages: [],
  };
};

export const getSession = async (id: string): Promise<ChatSession | null> => {
  const { stmts } = active();
  const row = stmts.getSession.get(id) as any;
  if (!row) return null;
  const messages = loadMessages(id);
  return rowToSession(row, messages);
};

export const getAllSessions = async (): Promise<ChatSession[]> => {
  const { stmts } = active();
  const rows = stmts.getAllSessions.all() as any[];
  // For listing, don't load messages (performance)
  return rows.map(row => rowToSession(row, []));
};

export const getSessionsPaginated = async (
  limit: number,
  userId: string,
  cursor?: string,
  search?: string
): Promise<{ sessions: (ChatSession & { messageCount: number; firstMessage: string | null })[]; hasMore: boolean }> => {
  const { db } = active();
  const baseSelect = `SELECT s.*,
    (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
    (SELECT m.content FROM messages m WHERE m.session_id = s.id AND m.role = 'user' ORDER BY m.rowid ASC LIMIT 1) AS first_message
    FROM sessions s`;

  const conditions: string[] = ['s.user_id = ?'];
  const params: any[] = [userId];

  if (cursor) {
    conditions.push('s.created_at < ?');
    params.push(cursor);
  }
  if (search) {
    conditions.push('s.title LIKE ?');
    params.push(`%${search}%`);
  }

  const where = ` WHERE ${conditions.join(' AND ')}`;
  params.push(limit + 1);

  const rows = db.prepare(
    `${baseSelect}${where} ORDER BY s.created_at DESC LIMIT ?`
  ).all(...params) as any[];

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();

  const sessions = rows.map(row => ({
    ...rowToSession(row, []),
    messageCount: row.message_count as number,
    firstMessage: (row.first_message as string) ?? null,
  }));

  return { sessions, hasMore };
};

export const updateSession = async (
  id: string,
  updates: Partial<Pick<ChatSession, 'title' | 'opencodeSessionId' | 'opencodeProjectId' | 'folderPath' | 'mode' | 'needsSummary' | 'sandboxPath'>>
): Promise<ChatSession | null> => {
  const { db, stmts } = active();
  const row = stmts.getSession.get(id) as any;
  if (!row) return null;

  const now = new Date().toISOString();
  const setClauses: string[] = ['updated_at = @updatedAt'];
  const params: any = { id, updatedAt: now };

  if (updates.title !== undefined) { setClauses.push('title = @title'); params.title = updates.title; }
  if (updates.opencodeSessionId !== undefined) { setClauses.push('opencode_session_id = @opcSessionId'); params.opcSessionId = updates.opencodeSessionId; }
  if (updates.opencodeProjectId !== undefined) { setClauses.push('opencode_project_id = @opcProjectId'); params.opcProjectId = updates.opencodeProjectId; }
  if (updates.folderPath !== undefined) { setClauses.push('folder_path = @folderPath'); params.folderPath = updates.folderPath; }
  if (updates.mode !== undefined) { setClauses.push('mode = @mode'); params.mode = updates.mode; }
  if (updates.needsSummary !== undefined) { setClauses.push('needs_summary = @needsSummary'); params.needsSummary = updates.needsSummary ? 1 : 0; }
  if (updates.sandboxPath !== undefined) { setClauses.push('sandbox_path = @sandboxPath'); params.sandboxPath = updates.sandboxPath; }

  db.prepare(`UPDATE sessions SET ${setClauses.join(', ')} WHERE id = @id`).run(params);

  log.debug(`Updated session: ${id}`);
  const updatedRow = stmts.getSession.get(id) as any;
  return updatedRow ? rowToSession(updatedRow, []) : null;
};

export const deleteSession = async (id: string): Promise<boolean> => {
  const { stmts } = active();
  const result = stmts.deleteSession.run(id);
  if (result.changes === 0) return false;
  log.debug(`Deleted session: ${id}`);
  return true;
};

// Message operations

export const addMessage = async (
  sessionId: string,
  message: Omit<Message, 'timestamp'>
): Promise<Message | null> => {
  const { db, stmts } = active();
  const row = stmts.getSession.get(sessionId) as any;
  if (!row) {
    log.error(`addMessage: Session not found: ${sessionId}`);
    return null;
  }

  const now = new Date().toISOString();
  const fullMessage: Message = { ...message, timestamp: now };
  if (message.role === 'assistant') {
    fullMessage.finalText = fullMessage.finalText || '';
    fullMessage.finalReasoning = fullMessage.finalReasoning || '';
    fullMessage.parts = fullMessage.parts || [];
  }

  stmts.insertMessage.run({
    sessionId,
    id: message.id,
    role: message.role,
    content: message.content || null,
    images: message.images ? JSON.stringify(message.images) : null,
    finalText: fullMessage.finalText || null,
    finalReasoning: fullMessage.finalReasoning || null,
    timestamp: now,
  });

  // Insert parts if provided
  if (fullMessage.parts && fullMessage.parts.length > 0) {
    for (const part of fullMessage.parts) {
      stmts.upsertPart.run({
        sessionId,
        messageId: message.id,
        id: part.id,
        type: part.type,
        data: JSON.stringify(part),
        partOrder: part.order || 0,
        timestamp: part.timestamp || 0,
      });
    }
  }

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(now, sessionId);

  log.debug(`Added ${message.role} message: ${message.id}`);
  return fullMessage;
};

export const addMessages = async (
  sessionId: string,
  messages: Omit<Message, 'timestamp'>[]
): Promise<Message[]> => {
  const { db, stmts } = active();
  const row = stmts.getSession.get(sessionId) as any;
  if (!row) {
    log.error(`addMessages: Session not found: ${sessionId}`);
    return [];
  }

  const now = new Date().toISOString();
  const result: Message[] = [];

  const batchInsert = db.transaction(() => {
    for (const message of messages) {
      const fullMessage: Message = { ...message, timestamp: now };
      if (message.role === 'assistant') {
        fullMessage.finalText = fullMessage.finalText || '';
        fullMessage.finalReasoning = fullMessage.finalReasoning || '';
        fullMessage.parts = fullMessage.parts || [];
      }

      stmts.insertMessage.run({
        sessionId,
        id: message.id,
        role: message.role,
        content: message.content || null,
        images: message.images ? JSON.stringify(message.images) : null,
        finalText: fullMessage.finalText || null,
        finalReasoning: fullMessage.finalReasoning || null,
        timestamp: now,
      });

      if (fullMessage.parts && fullMessage.parts.length > 0) {
        for (const part of fullMessage.parts) {
          stmts.upsertPart.run({
            sessionId,
            messageId: message.id,
            id: part.id,
            type: part.type,
            data: JSON.stringify(part),
            partOrder: part.order || 0,
            timestamp: part.timestamp || 0,
          });
        }
      }

      result.push(fullMessage);
    }
    db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(now, sessionId);
  });

  batchInsert();

  log.debug(`Added ${messages.length} messages: [${messages.map(m => m.id).join(', ')}]`);
  return result;
};

export const getMessages = async (sessionId: string): Promise<Message[]> => {
  return loadMessages(sessionId);
};

export const updateAssistantMessage = async (
  sessionId: string,
  messageId: string,
  finalText: string
): Promise<Message | null> => {
  const { db } = active();
  log.debug(`updateAssistantMessage:`, {
    sessionId, messageId, finalTextLength: finalText?.length || 0,
  });

  const result = db.prepare(
    `UPDATE messages SET final_text = ? WHERE session_id = ? AND id = ?`
  ).run(finalText, sessionId, messageId);

  if (result.changes === 0) {
    log.error(`updateAssistantMessage: Message not found: ${messageId}`);
    return null;
  }

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);

  log.debug(`Message ${messageId} updated successfully`);
  // Return a minimal message object
  const row = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? AND id = ?`
  ).get(sessionId, messageId) as any;
  if (!row) return null;
  const partRows = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? AND message_id = ? ORDER BY part_order ASC`
  ).all(sessionId, messageId) as any[];
  return rowToMessage(row, partRows);
};

export const appendMessagePart = async (
  sessionId: string,
  messageId: string,
  part: StoredMessagePart
): Promise<boolean> => {
  if (!sessionId || !messageId || !part) {
    log.error(`appendMessagePart invalid input:`, { sessionId, messageId, partId: part?.id });
    return false;
  }

  try {
    const { stmts } = active();
    stmts.upsertPart.run({
      sessionId,
      messageId,
      id: part.id,
      type: part.type,
      data: JSON.stringify(part),
      partOrder: part.order || 0,
      timestamp: part.timestamp || 0,
    });

    return true;
  } catch (err) {
    log.warn(`appendMessagePart failed for ${messageId}:`, err);
    return false;
  }
};

export const updateMessageFinals = async (
  sessionId: string,
  messageId: string,
  finalText: string,
  finalReasoning?: string
): Promise<boolean> => {
  const { db } = active();
  const params: any[] = [finalText];
  let sql = `UPDATE messages SET final_text = ?`;
  if (finalReasoning) {
    sql += `, final_reasoning = ?`;
    params.push(finalReasoning);
  }
  sql += ` WHERE session_id = ? AND id = ?`;
  params.push(sessionId, messageId);

  const result = db.prepare(sql).run(...params);
  if (result.changes === 0) return false;

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);
  return true;
};

export const getLastEmptyAssistantMessageId = async (
  sessionId: string
): Promise<string | null> => {
  const { db } = active();
  // Find last assistant message with empty final_text
  const row = db.prepare(`
    SELECT id FROM messages
    WHERE session_id = ? AND role = 'assistant'
      AND (final_text IS NULL OR final_text = '')
      AND (content IS NULL OR content = '')
    ORDER BY rowid DESC LIMIT 1
  `).get(sessionId) as any;

  if (row) {
    log.debug(`Found last empty assistant: ${row.id}`);
    return row.id;
  }

  log.debug(`No empty assistant message found in session: ${sessionId}`);
  return null;
};

export const getMessageById = async (
  sessionId: string,
  messageId: string
): Promise<Message | null> => {
  const { db } = active();
  const row = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? AND id = ?`
  ).get(sessionId, messageId) as any;
  if (!row) return null;

  const partRows = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? AND message_id = ? ORDER BY part_order ASC`
  ).all(sessionId, messageId) as any[];

  return rowToMessage(row, partRows);
};

export const updateLastEmptyAssistantMessage = async (
  sessionId: string,
  finalText: string,
  finalReasoning?: string,
  parts?: StoredMessagePart[]
): Promise<Message | null> => {
  const { db, stmts } = active();
  log.debug(`updateLastEmptyAssistantMessage called:`, {
    sessionId,
    finalTextLength: finalText?.length || 0,
    finalReasoningLength: finalReasoning?.length || 0,
    partsCount: parts?.length || 0,
  });

  // Find the last empty assistant message
  const msgRow = db.prepare(`
    SELECT id FROM messages
    WHERE session_id = ? AND role = 'assistant'
      AND (final_text IS NULL OR final_text = '')
      AND (content IS NULL OR content = '')
    ORDER BY rowid DESC LIMIT 1
  `).get(sessionId) as any;

  if (!msgRow) {
    log.warn(`No empty assistant message found in session: ${sessionId}`);
    return null;
  }

  const messageId = msgRow.id;
  log.debug(`Found empty assistant message: ${messageId}`);

  const doUpdate = db.transaction(() => {
    // Update finals
    const updateParams: any[] = [finalText];
    let updateSql = `UPDATE messages SET final_text = ?, content = NULL`;
    if (finalReasoning) {
      updateSql += `, final_reasoning = ?`;
      updateParams.push(finalReasoning);
    }
    updateSql += ` WHERE session_id = ? AND id = ?`;
    updateParams.push(sessionId, messageId);
    db.prepare(updateSql).run(...updateParams);

    // Upsert parts
    if (parts && parts.length > 0) {
      for (const part of parts) {
        stmts.upsertPart.run({
          sessionId,
          messageId,
          id: part.id,
          type: part.type,
          data: JSON.stringify(part),
          partOrder: part.order || 0,
          timestamp: part.timestamp || 0,
        });
      }
      log.debug(`Merged parts: ${parts.length}`);
    }

    db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);
  });

  doUpdate();

  // Return the updated message
  const row = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? AND id = ?`
  ).get(sessionId, messageId) as any;
  const partRows = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? AND message_id = ? ORDER BY part_order ASC`
  ).all(sessionId, messageId) as any[];

  const result = rowToMessage(row, partRows);
  log.debug(`Message saved:`, {
    id: result.id,
    finalTextLength: result.finalText?.length || 0,
    partsCount: result.parts?.length || 0,
  });

  return result;
};

export const getSessionsNeedingSummary = async (): Promise<ChatSession[]> => {
  const { stmts } = active();
  const rows = stmts.getSessionsNeedingSummary.all() as any[];
  // Only load session metadata — messages are loaded lazily by generateSessionSummary
  return rows.map(row => rowToSession(row, []));
};

// --- Telegram & Discord Link Functions (Neon PostgreSQL via Prisma, uses ChannelLink model) ---

import { prisma } from '../../lib/prisma.js';


const generateLinkToken = (): string =>
  Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

const PENDING_PREFIX = 'pending:';

const toTelegramLink = (row: {
  id: string;
  channelUserId: string;
  cruxUserId: string | null;
  displayName: string | null;
  sessionId: string | null;
  status: string;
  createdAt: Date;
  lastMessageAt: Date;
}): TelegramLink => {
  const isPending = row.channelUserId.startsWith(PENDING_PREFIX);
  return {
    linkToken: isPending ? row.channelUserId.slice(PENDING_PREFIX.length) : row.id,
    userId: row.cruxUserId,
    telegramUserId: isPending ? (row.sessionId || null) : row.channelUserId,
    telegramDisplayName: row.displayName,
    status: row.status === 'approved' ? 'linked' : row.status as TelegramLink['status'],
    createdAt: row.createdAt.toISOString(),
    linkedAt: ['approved', 'linked'].includes(row.status) ? row.lastMessageAt.toISOString() : null,
  };
};

// ── Flow A: Web → Telegram (deep-link) ──

export const createTelegramLink = async (userId: string, _email: string | null): Promise<TelegramLink> => {
  const token = generateLinkToken();
  const row = await prisma.channelLink.create({
    data: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${token}`, cruxUserId: userId, status: 'pending' },
  });
  return toTelegramLink(row);
};

export const getTelegramLinkByToken = async (token: string): Promise<TelegramLink | undefined> => {
  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${token}` } },
  });
  return row ? toTelegramLink(row) : undefined;
};

export const completeTelegramLink = async (
  token: string,
  telegramUserId: string,
  displayName: string,
): Promise<TelegramLink | undefined> => {
  try {
    const pending = await prisma.channelLink.findUnique({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${token}` } },
    });
    if (!pending) return undefined;

    // Mark pending row as linked (for frontend polling)
    await prisma.channelLink.update({
      where: { id: pending.id },
      data: { status: 'linked', displayName, lastMessageAt: new Date() },
    });

    // Upsert the real channel link for auth
    const row = await prisma.channelLink.upsert({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: telegramUserId } },
      create: { channelType: 'telegram', channelUserId: telegramUserId, displayName, cruxUserId: pending.cruxUserId, status: 'approved' },
      update: { displayName, cruxUserId: pending.cruxUserId, status: 'approved', lastMessageAt: new Date() },
    });

    telegramLinkCache.delete(telegramUserId);

    return {
      linkToken: token,
      userId: row.cruxUserId,
      telegramUserId: row.channelUserId,
      telegramDisplayName: row.displayName,
      status: 'linked',
      createdAt: row.createdAt.toISOString(),
      linkedAt: row.lastMessageAt.toISOString(),
    };
  } catch {
    return undefined;
  }
};

// ── Flow B: Telegram → Web (auth flow) ──

const telegramLinkCache = new Map<string, { result: TelegramLink | null; expiresAt: number }>();

export const getLinkedTelegramUser = async (telegramUserId: string): Promise<TelegramLink | null> => {
  const cached = telegramLinkCache.get(telegramUserId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: telegramUserId } },
  });

  if (!row || row.status !== 'approved' || !row.cruxUserId) {
    telegramLinkCache.set(telegramUserId, { result: null, expiresAt: Date.now() + 30000 });
    return null;
  }

  const result = toTelegramLink(row);
  telegramLinkCache.set(telegramUserId, { result, expiresAt: Date.now() + 30000 });
  return result;
};

export const getLinkedTelegramByCruxUser = async (cruxUserId: string): Promise<TelegramLink | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { channelType: 'telegram', cruxUserId, status: 'approved' },
  });
  return row ? toTelegramLink(row) : null;
};

export const unlinkTelegramByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'telegram', cruxUserId, status: 'approved' },
  });
  return result.count > 0;
};

export const unlinkTelegramByTelegramUser = async (telegramUserId: string): Promise<boolean> => {
  telegramLinkCache.delete(telegramUserId);
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'telegram', channelUserId: telegramUserId, status: 'approved' },
  });
  return result.count > 0;
};

export const unlinkWhatsAppByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'whatsapp', cruxUserId, status: 'approved' },
  });
  return result.count > 0;
};

export const createTelegramAuthToken = async (telegramUserId: string, displayName: string): Promise<TelegramLink> => {
  const token = generateLinkToken();
  const row = await prisma.channelLink.create({
    data: {
      channelType: 'telegram',
      channelUserId: `${PENDING_PREFIX}${token}`,
      displayName,
      status: 'pending_auth',
      sessionId: telegramUserId,
    },
  });
  return toTelegramLink(row);
};

export const completeTelegramAuthToken = async (
  linkToken: string,
  telegramUserId: string,
  userId: string,
  _email: string | null,
): Promise<TelegramLink | undefined> => {
  try {
    const pending = await prisma.channelLink.findUnique({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${linkToken}` } },
    });
    if (!pending) return undefined;

    // Mark pending row as linked (for any polling)
    await prisma.channelLink.update({
      where: { id: pending.id },
      data: { status: 'linked', lastMessageAt: new Date() },
    });

    // Upsert the real channel link
    const row = await prisma.channelLink.upsert({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: telegramUserId } },
      create: { channelType: 'telegram', channelUserId: telegramUserId, displayName: pending.displayName, cruxUserId: userId, status: 'approved' },
      update: { cruxUserId: userId, status: 'approved', lastMessageAt: new Date() },
    });

    telegramLinkCache.delete(telegramUserId);

    return {
      linkToken,
      userId: row.cruxUserId,
      telegramUserId: row.channelUserId,
      telegramDisplayName: row.displayName,
      status: 'linked',
      createdAt: row.createdAt.toISOString(),
      linkedAt: row.lastMessageAt.toISOString(),
    };
  } catch {
    return undefined;
  }
};

// ============================================
// Discord Link Functions (uses ChannelLink model)
// ============================================


const discordLinkCache = new Map<string, { result: DiscordLink | null; expiresAt: number }>();

export const getLinkedDiscordUser = async (discordUserId: string): Promise<DiscordLink | null> => {
  const cached = discordLinkCache.get(discordUserId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: discordUserId } },
  });
  if (!row || row.status !== 'approved' || !row.cruxUserId) {
    discordLinkCache.set(discordUserId, { result: null, expiresAt: Date.now() + 30000 });
    return null;
  }
  const result: DiscordLink = {
    id: row.id, discordUserId: row.channelUserId, displayName: row.displayName,
    cruxUserId: row.cruxUserId, status: row.status, createdAt: row.createdAt.toISOString(),
  };
  discordLinkCache.set(discordUserId, { result, expiresAt: Date.now() + 30000 });
  return result;
};

export const getLinkedDiscordByCruxUser = async (cruxUserId: string): Promise<DiscordLink | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { channelType: 'discord', cruxUserId, status: 'approved' },
  });
  if (!row) return null;
  return {
    id: row.id, discordUserId: row.channelUserId, displayName: row.displayName,
    cruxUserId: row.cruxUserId, status: row.status, createdAt: row.createdAt.toISOString(),
  };
};

export const createDiscordLink = async (userId: string): Promise<{ linkToken: string }> => {
  const linkToken = generateLinkToken();
  await prisma.channelLink.upsert({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: `pending:${linkToken}` } },
    create: { channelType: 'discord', channelUserId: `pending:${linkToken}`, cruxUserId: userId, status: 'pending' },
    update: {},
  });
  return { linkToken };
};

export const completeDiscordLink = async (
  linkToken: string, discordUserId: string, displayName: string,
): Promise<DiscordLink | null> => {
  const pending = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: `pending:${linkToken}` } },
  });
  // Only accept tokens that have been verified via the web auth page
  if (!pending || pending.status !== 'verified') return null;

  const age = Date.now() - new Date(pending.createdAt).getTime();
  if (age > 10 * 60 * 1000) {
    await prisma.channelLink.delete({ where: { id: pending.id } });
    return null;
  }

  await prisma.channelLink.delete({ where: { id: pending.id } });

  const row = await prisma.channelLink.upsert({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: discordUserId } },
    create: { channelType: 'discord', channelUserId: discordUserId, displayName, cruxUserId: pending.cruxUserId, status: 'approved' },
    update: { displayName, cruxUserId: pending.cruxUserId, status: 'approved', lastMessageAt: new Date() },
  });

  return {
    id: row.id, discordUserId: row.channelUserId, displayName: row.displayName,
    cruxUserId: row.cruxUserId, status: row.status, createdAt: row.createdAt.toISOString(),
  };
};

export const unlinkDiscordByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  const result = await prisma.channelLink.deleteMany({ where: { channelType: 'discord', cruxUserId, status: 'approved' } });
  return result.count > 0;
};

export const unlinkDiscordByDiscordUser = async (discordUserId: string): Promise<boolean> => {
  const result = await prisma.channelLink.deleteMany({ where: { channelType: 'discord', channelUserId: discordUserId, status: 'approved' } });
  return result.count > 0;
};
