// services/browser-extension/extensionDb.ts

import Database from 'better-sqlite3';
import { getUserPaths } from '../../config.js';
import { ensureParentDir } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EXT-DB');

const databaseByUsername = new Map<string, Database.Database>();

function getUserDatabase(username: string): Database.Database {
  let database = databaseByUsername.get(username);
  if (database) return database;

  const sqlitePath = getUserPaths(username).sqlitePath;
  ensureParentDir(sqlitePath);
  database = new Database(sqlitePath);
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');

  database.exec(`
    CREATE TABLE IF NOT EXISTS extension_sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL DEFAULT 'default',
      title TEXT,
      opencode_session_id TEXT,
      engine_name TEXT,
      model TEXT,
      provider TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS extension_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT,
      message_type TEXT DEFAULT 'chat',
      request_id TEXT,
      metadata TEXT,
      is_final INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES extension_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ext_messages_session ON extension_messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_ext_sessions_updated ON extension_sessions(updated_at);

    CREATE TABLE IF NOT EXISTS extension_message_parts (
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT NOT NULL,
      part_order INTEGER NOT NULL DEFAULT 0,
      timestamp INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session_id, message_id, id)
    );

    CREATE INDEX IF NOT EXISTS idx_ext_parts_message ON extension_message_parts(session_id, message_id);

    CREATE TABLE IF NOT EXISTS uploaded_images (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      path TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  // Migration: add opencode_session_id if missing
  try {
    database.exec('ALTER TABLE extension_sessions ADD COLUMN opencode_session_id TEXT');
  } catch {
  }

  try {
    database.exec('ALTER TABLE extension_messages ADD COLUMN final_text TEXT');
  } catch {
  }

  databaseByUsername.set(username, database);
  log.info(`Extension DB initialized for user: ${username}`);
  return database;
}

// ── Session CRUD ──

export interface ExtSession {
  id: string;
  projectId: string;
  title: string | null;
  opencodeSessionId: string | null;
  engineName: string | null;
  model: string | null;
  provider: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExtSessionListItem extends ExtSession {
  messageCount: number;
  firstMessage: string | null;
}

export function saveSession(username: string, session: ExtSession): void {
  const database = getUserDatabase(username);
  database.prepare(`
    INSERT INTO extension_sessions (id, project_id, title, opencode_session_id, engine_name, model, provider, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      project_id = excluded.project_id,
      title = excluded.title,
      opencode_session_id = excluded.opencode_session_id,
      engine_name = excluded.engine_name,
      model = excluded.model,
      provider = excluded.provider,
      updated_at = excluded.updated_at
  `).run(
    session.id, session.projectId, session.title, session.opencodeSessionId,
    session.engineName, session.model, session.provider, session.createdAt, session.updatedAt,
  );
}

export function updateOpencodeSessionId(username: string, sessionId: string, opencodeSessionId: string): void {
  const database = getUserDatabase(username);
  database.prepare('UPDATE extension_sessions SET opencode_session_id = ?, updated_at = ? WHERE id = ?')
    .run(opencodeSessionId, new Date().toISOString(), sessionId);
}

export function getSession(username: string, sessionId: string): ExtSession | null {
  const database = getUserDatabase(username);
  const row = database.prepare('SELECT * FROM extension_sessions WHERE id = ?').get(sessionId) as any;
  if (!row) return null;
  return mapSessionRow(row);
}

export function listSessionsPaginated(
  username: string,
  limit: number,
  cursor?: string,
  search?: string,
): { sessions: ExtSessionListItem[]; hasMore: boolean } {
  const database = getUserDatabase(username);

  const whereClauses: string[] = [];
  const queryParams: any[] = [];

  if (cursor) {
    whereClauses.push('s.updated_at < ?');
    queryParams.push(cursor);
  }
  if (search) {
    whereClauses.push('s.title LIKE ?');
    queryParams.push(`%${search}%`);
  }

  const whereClause = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';
  queryParams.push(limit + 1);

  const rows = database.prepare(`
    SELECT s.*,
      (SELECT COUNT(*) FROM extension_messages m WHERE m.session_id = s.id) AS message_count,
      (SELECT m.content FROM extension_messages m WHERE m.session_id = s.id AND m.role = 'user' ORDER BY m.created_at ASC LIMIT 1) AS first_message
    FROM extension_sessions s
    ${whereClause}
    ORDER BY s.updated_at DESC
    LIMIT ?
  `).all(...queryParams) as any[];

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();

  return {
    sessions: rows.map(mapSessionListRow),
    hasMore,
  };
}

export function updateSessionTitle(username: string, sessionId: string, title: string): void {
  const database = getUserDatabase(username);
  database.prepare('UPDATE extension_sessions SET title = ?, updated_at = ? WHERE id = ?')
    .run(title, new Date().toISOString(), sessionId);
}

export function touchSession(username: string, sessionId: string): void {
  const database = getUserDatabase(username);
  database.prepare('UPDATE extension_sessions SET updated_at = ? WHERE id = ?')
    .run(new Date().toISOString(), sessionId);
}

export function deleteSessionFromDb(username: string, sessionId: string): void {
  const database = getUserDatabase(username);
  database.prepare('DELETE FROM extension_sessions WHERE id = ?').run(sessionId);
}

// ── Message CRUD ──

export interface ExtMessage {
  id: string;
  sessionId: string;
  role: string;
  content: string;
  messageType: string;
  requestId: string | null;
  metadata: string | null; // JSON string
  isFinal: boolean;
  createdAt: string;
}

export function saveMessage(username: string, message: ExtMessage): void {
  const database = getUserDatabase(username);
  database.prepare(`
    INSERT INTO extension_messages (id, session_id, role, content, message_type, request_id, metadata, is_final, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      content = excluded.content,
      message_type = excluded.message_type,
      request_id = excluded.request_id,
      metadata = excluded.metadata,
      is_final = excluded.is_final
  `).run(
    message.id, message.sessionId, message.role, message.content, message.messageType,
    message.requestId, message.metadata, message.isFinal ? 1 : 0, message.createdAt,
  );
}

export function getMessagesPaginated(
  username: string,
  sessionId: string,
  limit: number,
  cursor?: string,
): { messages: ExtMessage[]; hasMore: boolean } {
  const database = getUserDatabase(username);

  const whereClauses = ['session_id = ?'];
  const queryParams: any[] = [sessionId];

  if (cursor) {
    whereClauses.push('created_at < ?');
    queryParams.push(cursor);
  }

  queryParams.push(limit + 1);

  const rows = database.prepare(`
    SELECT * FROM extension_messages
    WHERE ${whereClauses.join(' AND ')}
    ORDER BY rowid ASC
    LIMIT ?
  `).all(...queryParams) as any[];

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();

  return {
    messages: rows.map(mapMessageRow),
    hasMore,
  };
}

export function updateMessageFinalText(username: string, sessionId: string, messageId: string, finalText: string): void {
  const database = getUserDatabase(username);
  database.prepare('UPDATE extension_messages SET content = ?, final_text = ?, is_final = 1 WHERE id = ? AND session_id = ?')
    .run(finalText, finalText, messageId, sessionId);
}

export function deleteMessagesForSession(username: string, sessionId: string): number {
  const database = getUserDatabase(username);
  database.prepare('DELETE FROM extension_message_parts WHERE session_id = ?').run(sessionId);
  const result = database.prepare('DELETE FROM extension_messages WHERE session_id = ?').run(sessionId);
  return result.changes;
}

// ── Message Parts CRUD ──

export interface ExtMessagePart {
  sessionId: string;
  messageId: string;
  id: string;
  type: 'reasoning' | 'text' | 'tool';
  data: Record<string, any>;
  partOrder: number;
  timestamp: number;
}

let partOrderCounter = 0;

export function savePart(username: string, part: ExtMessagePart): void {
  const database = getUserDatabase(username);
  database.prepare(`
    INSERT INTO extension_message_parts (session_id, message_id, id, type, data, part_order, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id, message_id, id) DO UPDATE SET
      data = excluded.data, part_order = excluded.part_order, timestamp = excluded.timestamp
  `).run(
    part.sessionId, part.messageId, part.id, part.type,
    JSON.stringify(part.data), part.partOrder, part.timestamp,
  );
}

export function nextPartOrder(): number {
  return ++partOrderCounter;
}

export function getPartsForMessage(username: string, sessionId: string, messageId: string): ExtMessagePart[] {
  const database = getUserDatabase(username);
  const rows = database.prepare(`
    SELECT * FROM extension_message_parts
    WHERE session_id = ? AND message_id = ?
    ORDER BY part_order ASC, timestamp ASC
  `).all(sessionId, messageId) as any[];

  return rows.map((row: any) => ({
    sessionId: row.session_id,
    messageId: row.message_id,
    id: row.id,
    type: row.type,
    data: JSON.parse(row.data || '{}'),
    partOrder: row.part_order,
    timestamp: row.timestamp,
  }));
}

export function getMessagesWithParts(
  username: string,
  sessionId: string,
  limit: number,
): { messages: Array<ExtMessage & { parts: ExtMessagePart[] }>; hasMore: boolean } {
  const database = getUserDatabase(username);

  const messageRows = database.prepare(`
    SELECT * FROM extension_messages
    WHERE session_id = ?
    ORDER BY rowid ASC
    LIMIT ?
  `).all(sessionId, limit + 1) as any[];

  const hasMore = messageRows.length > limit;
  if (hasMore) messageRows.pop();

  const messages = messageRows.map((row: any) => {
    const message = mapMessageRow(row);
    const partRows = database.prepare(`
      SELECT * FROM extension_message_parts
      WHERE session_id = ? AND message_id = ?
      ORDER BY part_order ASC, timestamp ASC
    `).all(sessionId, message.id) as any[];

    const parts: ExtMessagePart[] = partRows.map((partRow: any) => ({
      sessionId: partRow.session_id,
      messageId: partRow.message_id,
      id: partRow.id,
      type: partRow.type,
      data: JSON.parse(partRow.data || '{}'),
      partOrder: partRow.part_order,
      timestamp: partRow.timestamp,
    }));

    return { ...message, parts };
  });

  return { messages, hasMore };
}

// ── Row mappers ──

function mapSessionRow(row: any): ExtSession {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    opencodeSessionId: row.opencode_session_id || null,
    engineName: row.engine_name,
    model: row.model,
    provider: row.provider,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSessionListRow(row: any): ExtSessionListItem {
  return {
    ...mapSessionRow(row),
    messageCount: row.message_count || 0,
    firstMessage: row.first_message || null,
  };
}

function mapMessageRow(row: any): ExtMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content || '',
    messageType: row.message_type || 'chat',
    requestId: row.request_id,
    metadata: row.metadata,
    isFinal: !!row.is_final,
    createdAt: row.created_at,
  };
}

// ── Uploaded Images (persistent metadata) ──

export interface StoredUploadedImage {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  path: string;
  size: number;
  createdAt: string;
}

export function saveUploadedImage(username: string, uploadedImage: StoredUploadedImage): void {
  const database = getUserDatabase(username);
  database.prepare(`
    INSERT INTO uploaded_images (id, filename, original_name, mime_type, path, size, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      path = excluded.path,
      size = excluded.size
  `).run(
    uploadedImage.id,
    uploadedImage.filename,
    uploadedImage.originalName,
    uploadedImage.mimeType,
    uploadedImage.path,
    uploadedImage.size,
    uploadedImage.createdAt,
  );
}

export function getUploadedImageFromDb(username: string, id: string): StoredUploadedImage | null {
  const database = getUserDatabase(username);
  const row = database.prepare('SELECT * FROM uploaded_images WHERE id = ?').get(id) as any;
  if (!row) return null;
  return {
    id: row.id,
    filename: row.filename,
    originalName: row.original_name,
    mimeType: row.mime_type,
    path: row.path,
    size: row.size,
    createdAt: row.created_at,
  };
}
